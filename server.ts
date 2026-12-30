import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import {
  BUILTIN_SAMPLE_PRS,
  RawFileDiff,
  parseRawGitDiff,
  scanPullRequestFiles,
} from "./src/engine/scanner.ts";
import { Finding, PullRequestSummary, ReviewReport } from "./src/types.ts";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 4000;
const DATA_DIR = path.join(process.cwd(), ".data");
const REVIEWS_FILE = path.join(DATA_DIR, "reviews.json");

app.use(
  express.json({
    limit: "10mb",
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

function loadReviewHistory(): ReviewReport[] {
  try {
    if (!fs.existsSync(REVIEWS_FILE)) return [];
    const raw = fs.readFileSync(REVIEWS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveReviewReport(report: ReviewReport): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const current = loadReviewHistory();
    const updated = [report, ...current.filter((r) => r.id !== report.id)].slice(0, 20);
    fs.writeFileSync(REVIEWS_FILE, JSON.stringify(updated, null, 2));
  } catch (err) {
    console.warn("Could not persist review report:", err);
  }
}

type GitHubTarget =
  | { kind: "pr"; owner: string; repo: string; pullNumber: number }
  | { kind: "commit"; owner: string; repo: string; sha: string }
  | { kind: "repo"; owner: string; repo: string };

function parseGitHubTarget(input: string): GitHubTarget | null {
  const trimmed = input.trim();
  const prUrlMatch = trimmed.match(/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i);
  if (prUrlMatch) {
    return {
      kind: "pr",
      owner: prUrlMatch[1],
      repo: prUrlMatch[2].replace(/\.git$/, ""),
      pullNumber: parseInt(prUrlMatch[3], 10),
    };
  }
  const commitUrlMatch = trimmed.match(/github\.com\/([^/\s]+)\/([^/\s]+)\/commit\/([0-9a-f]{7,40})/i);
  if (commitUrlMatch) {
    return {
      kind: "commit",
      owner: commitUrlMatch[1],
      repo: commitUrlMatch[2].replace(/\.git$/, ""),
      sha: commitUrlMatch[3],
    };
  }
  const shortPrMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/);
  if (shortPrMatch) {
    return {
      kind: "pr",
      owner: shortPrMatch[1],
      repo: shortPrMatch[2],
      pullNumber: parseInt(shortPrMatch[3], 10),
    };
  }
  const repoUrlMatch = trimmed.match(
    /github\.com\/([^/\s?#]+)\/([^/\s?#]+?)(?:\.git)?(?:\/(?:pulls|commits|tree\/[^/\s?#]+)?)?\/?$/i
  );
  if (repoUrlMatch) {
    return {
      kind: "repo",
      owner: repoUrlMatch[1],
      repo: repoUrlMatch[2].replace(/\.git$/, ""),
    };
  }
  const shortRepoMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortRepoMatch) {
    return {
      kind: "repo",
      owner: shortRepoMatch[1],
      repo: shortRepoMatch[2],
    };
  }
  return null;
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "DiffGuard-PR-Reviewer",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

interface GitHubFileEntry {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

function mapGitHubFiles(files: GitHubFileEntry[]): RawFileDiff[] {
  return files.slice(0, 50).map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    patch: f.patch || "",
  }));
}

async function fetchGitHubPullRequest(
  owner: string,
  repo: string,
  pullNumber: number
): Promise<{ pr: PullRequestSummary; files: RawFileDiff[] }> {
  const headers = githubHeaders();
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${pullNumber}`;
  const [prRes, filesRes] = await Promise.all([
    fetch(base, { headers, signal: AbortSignal.timeout(15000) }),
    fetch(`${base}/files?per_page=50`, { headers, signal: AbortSignal.timeout(15000) }),
  ]);

  if (!prRes.ok) {
    const errText = await prRes.text();
    throw new Error(`GitHub PR lookup failed (${prRes.status}): ${errText.slice(0, 160)}`);
  }
  if (!filesRes.ok) {
    throw new Error(`GitHub PR files fetch failed (${filesRes.status})`);
  }

  const prJson = (await prRes.json()) as {
    title: string;
    html_url: string;
    user?: { login?: string };
    head?: { ref?: string };
    base?: { ref?: string };
  };
  const filesJson = (await filesRes.json()) as GitHubFileEntry[];

  return {
    pr: {
      source: "github",
      title: prJson.title,
      repo: `${owner}/${repo}`,
      prNumber: pullNumber,
      author: prJson.user?.login || "unknown",
      url: prJson.html_url,
      branchInfo: `${prJson.head?.ref || "head"} -> ${prJson.base?.ref || "base"}`,
    },
    files: mapGitHubFiles(filesJson),
  };
}

async function fetchGitHubCommit(
  owner: string,
  repo: string,
  sha: string
): Promise<{ pr: PullRequestSummary; files: RawFileDiff[] }> {
  const headers = githubHeaders();
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub commit lookup failed (${res.status}): ${errText.slice(0, 160)}`);
  }

  const commitJson = (await res.json()) as {
    sha: string;
    html_url: string;
    commit?: { message?: string; author?: { name?: string } };
    author?: { login?: string };
    files?: GitHubFileEntry[];
  };

  const title = (commitJson.commit?.message || `Commit ${sha.slice(0, 7)}`).split(/\r?\n/)[0];
  return {
    pr: {
      source: "github",
      title,
      repo: `${owner}/${repo}`,
      author: commitJson.author?.login || commitJson.commit?.author?.name || "unknown",
      url: commitJson.html_url,
      branchInfo: `commit ${commitJson.sha.slice(0, 7)}`,
    },
    files: mapGitHubFiles(commitJson.files || []),
  };
}

async function fetchGitHubRepoTarget(
  owner: string,
  repo: string
): Promise<{ pr: PullRequestSummary; files: RawFileDiff[] }> {
  const headers = githubHeaders();
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const pullsRes = await fetch(`${base}/pulls?state=all&per_page=1`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!pullsRes.ok) {
    const errText = await pullsRes.text();
    throw new Error(`GitHub repository lookup failed (${pullsRes.status}): ${errText.slice(0, 160)}`);
  }
  const pulls = (await pullsRes.json()) as Array<{ number: number }>;
  if (pulls.length > 0) {
    return fetchGitHubPullRequest(owner, repo, pulls[0].number);
  }

  const commitsRes = await fetch(`${base}/commits?per_page=1`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!commitsRes.ok) {
    throw new Error(`GitHub commits lookup failed (${commitsRes.status})`);
  }
  const commits = (await commitsRes.json()) as Array<{ sha: string }>;
  if (commits.length === 0) {
    throw new Error(`Repository ${owner}/${repo} has no pull requests or commits to scan.`);
  }
  return fetchGitHubCommit(owner, repo, commits[0].sha);
}

let aiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  if (!aiClient) {
    aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "OFFLINE_MODE" });
  }
  return aiClient;
}

app.get("/api/samples", (_req, res) => {
  res.json({
    samples: BUILTIN_SAMPLE_PRS.map((s) => ({
      id: s.id,
      label: s.label,
      repo: s.pr.repo,
      title: s.pr.title,
      author: s.pr.author,
      description: s.description,
    })),
  });
});

app.get("/api/reviews", (_req, res) => {
  const items = loadReviewHistory().map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    pr: r.pr,
    riskScore: r.riskScore,
    riskTier: r.riskTier,
    counts: r.counts,
  }));
  res.json({ reviews: items });
});

app.get("/api/reviews/:id", (req, res) => {
  const found = loadReviewHistory().find((r) => r.id === req.params.id);
  if (!found) {
    return res.status(404).json({ error: "NOT_FOUND", message: "Review report not found." });
  }
  res.json({ report: found });
});

app.delete("/api/reviews/:id", (req, res) => {
  const existing = loadReviewHistory();
  const filtered = existing.filter((r) => r.id !== req.params.id);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(REVIEWS_FILE, JSON.stringify(filtered, null, 2));
  res.json({ ok: true });
});

app.post("/api/review/scan", async (req, res) => {
  try {
    const { sampleId, prUrl, rawDiff, customTitle } = req.body as {
      sampleId?: string;
      prUrl?: string;
      rawDiff?: string;
      customTitle?: string;
    };

    let prSummary: PullRequestSummary;
    let rawFiles: RawFileDiff[];

    if (sampleId) {
      const sample = BUILTIN_SAMPLE_PRS.find((s) => s.id === sampleId);
      if (!sample) {
        return res.status(404).json({ error: "SAMPLE_NOT_FOUND", message: "Unknown sample PR ID." });
      }
      prSummary = sample.pr;
      rawFiles = sample.files;
    } else if (rawDiff && rawDiff.trim()) {
      rawFiles = parseRawGitDiff(rawDiff);
      prSummary = {
        source: "raw",
        title: customTitle?.trim() || "Pasted Unified Diff Inspection",
        repo: "local/pasted-diff",
        author: "local-user",
      };
    } else if (prUrl && prUrl.trim()) {
      const parsed = parseGitHubTarget(prUrl);
      if (!parsed) {
        return res.status(400).json({
          error: "INVALID_PR_URL",
          message:
            "Enter a GitHub PR URL (https://github.com/owner/repo/pull/123), commit URL (.../commit/<sha>), repo URL (https://github.com/owner/repo), or owner/repo#123.",
        });
      }
      const fetched =
        parsed.kind === "pr"
          ? await fetchGitHubPullRequest(parsed.owner, parsed.repo, parsed.pullNumber)
          : parsed.kind === "commit"
          ? await fetchGitHubCommit(parsed.owner, parsed.repo, parsed.sha)
          : await fetchGitHubRepoTarget(parsed.owner, parsed.repo);
      prSummary = fetched.pr;
      rawFiles = fetched.files;
    } else {
      return res.status(400).json({
        error: "MISSING_INPUT",
        message: "Provide a GitHub PR URL, sampleId, or raw unified diff.",
      });
    }

    const report = scanPullRequestFiles(prSummary, rawFiles);
    saveReviewReport(report);
    res.json({ report });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Scan failed.";
    res.status(502).json({ error: "SCAN_FAILED", message });
  }
});

app.post("/api/review/ai", async (req, res) => {
  try {
    const { pr, riskScore, riskTier, findings, files } = req.body as {
      pr: PullRequestSummary;
      riskScore: number;
      riskTier: string;
      findings: Finding[];
      files?: Array<{ filename: string; status: string; patch: string }>;
    };

    const compactDiffs = (files || []).slice(0, 6).map((f) => ({
      filename: f.filename,
      status: f.status,
      patch: (f.patch || "").slice(0, 3000),
    }));

    if (!process.env.GEMINI_API_KEY) {
      return res.status(200).json({
        error: "GEMINI_API_KEY_MISSING",
        fallbackSummary: {
          executiveVerdict: findings.some((f) => f.severity === "critical") ? "request_changes" : "approve",
          summary: `Deterministic scan completed with risk score ${riskScore}/100 (${riskTier}). Configure GEMINI_API_KEY in .env to generate code patches.`,
          remediations: findings.slice(0, 4).map((f) => ({
            findingId: f.id,
            explanation: f.rationale,
            suggestedPatch: `// ${f.recommendation}\n// Flagged: ${f.snippet}`,
            verificationSteps: "Re-run unit tests and DiffGuard scan after patching.",
          })),
          diffSuggestions:
            findings.length === 0 && compactDiffs[0]
              ? [
                  {
                    file: compactDiffs[0].filename,
                    line: 1,
                    title: "Configure GEMINI_API_KEY for AI Diff Suggestions",
                    explanation: "No security vulnerabilities were flagged. Add GEMINI_API_KEY in .env to generate contextual refactorings.",
                    suggestedPatch: `// Add GEMINI_API_KEY in .env to review ${compactDiffs[0].filename}`,
                    verificationSteps: "Re-run AI Patch Review after configuring GEMINI_API_KEY.",
                  },
                ]
              : [],
          architectureNotes: [
            "Keep static secret and sink checks running before merge.",
          ],
        },
      });
    }

    const ai = getAiClient();
    const compactFindings = findings.slice(0, 12).map((f) => ({
      id: f.id,
      ruleId: f.ruleId,
      severity: f.severity,
      file: f.file,
      line: f.line,
      title: f.title,
      snippet: f.snippet,
    }));

    const hasFindings = compactFindings.length > 0;
    const prompt = hasFindings
      ? `Review this Pull Request security & quality report:
PR Title: ${pr?.title}
Repository: ${pr?.repo}
Deterministic Risk Score: ${riskScore}/100 (${riskTier})
Flagged Findings:
${JSON.stringify(compactFindings, null, 2)}

Provide:
1. executiveVerdict ("approve", "request_changes", or "comment")
2. summary (2-3 crisp sentences for the PR author)
3. remediations (for each critical/warning findingId, explain the attack vector/risk and write a minimal secure replacement code snippet in suggestedPatch plus verificationSteps)
4. diffSuggestions (return empty array [] when remediations are present)
5. architectureNotes (2-3 concise engineering recommendations)`
      : `Review this clean Pull Request diff (0 static security vulnerabilities were flagged):
PR Title: ${pr?.title}
Repository: ${pr?.repo}
Deterministic Risk Score: ${riskScore}/100 (${riskTier})
Changed Files & Unified Diffs:
${JSON.stringify(compactDiffs, null, 2)}

Provide:
1. executiveVerdict ("approve" or "comment")
2. summary (2-3 crisp sentences reviewing the diff)
3. remediations (empty array [])
4. diffSuggestions (1-3 concrete, high-signal code improvements for edge cases, validation, performance, or maintainability grounded strictly in the provided diff hunks, with exact file, added/changed line number from the diff hunk, short title, explanation, minimal replacement code in suggestedPatch, and verificationSteps)
5. architectureNotes (2-3 concise engineering recommendations)`;

    const candidateModels = [
      "gemini-3-flash-preview",
      "gemini-3.1-flash-lite",
      "gemini-2.5-flash",
    ];

    const configBase = {
      systemInstruction:
        "You are a Staff Application Security & Architecture Engineer reviewing GitHub Pull Requests. Ground every patch or suggestion strictly in the provided findings or diff hunks and return valid JSON matching the schema.",
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveVerdict: { type: Type.STRING },
          summary: { type: Type.STRING },
          remediations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                findingId: { type: Type.STRING },
                explanation: { type: Type.STRING },
                suggestedPatch: { type: Type.STRING },
                verificationSteps: { type: Type.STRING },
              },
              required: ["findingId", "explanation", "suggestedPatch", "verificationSteps"],
            },
          },
          diffSuggestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                file: { type: Type.STRING },
                line: { type: Type.NUMBER },
                title: { type: Type.STRING },
                explanation: { type: Type.STRING },
                suggestedPatch: { type: Type.STRING },
                verificationSteps: { type: Type.STRING },
              },
              required: ["file", "line", "title", "explanation", "suggestedPatch", "verificationSteps"],
            },
          },
          architectureNotes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["executiveVerdict", "summary", "remediations", "diffSuggestions", "architectureNotes"],
      },
    };

    let responseText = "";
    let modelUsed = candidateModels[0];
    let lastErr: unknown = null;

    for (const model of candidateModels) {
      try {
        const result = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...configBase,
            abortSignal: AbortSignal.timeout(20000),
          },
        });
        responseText = result.text || "{}";
        modelUsed = model;
        lastErr = null;
        break;
      } catch (err: unknown) {
        lastErr = err;
        const status = (err as { status?: number })?.status;
        if (status === 401 || status === 403) throw err;
      }
    }

    if (lastErr) throw lastErr;
    res.json({ aiReview: JSON.parse(responseText), modelUsed });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "AI review failed.";
    res.status(500).json({ error: "AI_REVIEW_FAILED", message });
  }
});

// GitHub Webhook receiver with HMAC-SHA256 verification when GITHUB_WEBHOOK_SECRET is configured
app.post("/api/webhook/github", async (req, res) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  const sigHeader = req.headers["x-hub-signature-256"] as string | undefined;

  if (secret) {
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    if (!sigHeader || !rawBody) {
      return res.status(401).json({ error: "MISSING_SIGNATURE" });
    }
    const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    const sigBuf = Buffer.from(sigHeader);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(401).json({ error: "INVALID_SIGNATURE" });
    }
  }

  const event = req.headers["x-github-event"];
  const action = req.body?.action;
  const prNumber = req.body?.pull_request?.number;
  const repoFull = req.body?.repository?.full_name;

  if (event === "pull_request" && (action === "opened" || action === "synchronize") && prNumber && repoFull) {
    try {
      const [owner, repo] = String(repoFull).split("/");
      const fetched = await fetchGitHubPullRequest(owner, repo, Number(prNumber));
      const report = scanPullRequestFiles(fetched.pr, fetched.files);
      saveReviewReport(report);
      return res.json({ status: "scanned", reviewId: report.id, riskScore: report.riskScore });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Webhook scan failed";
      return res.status(500).json({ error: "WEBHOOK_SCAN_FAILED", message: msg });
    }
  }

  res.json({ status: "ignored", event, action });
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`DiffGuard running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("DiffGuard startup failed:", err);
});

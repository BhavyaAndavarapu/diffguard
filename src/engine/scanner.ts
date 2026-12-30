import { DiffLine, Finding, PullRequestSummary, ReviewReport, ScannedFile, Severity } from "../types.ts";

export interface RawFileDiff {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
}

interface RulePattern {
  ruleId: string;
  title: string;
  category: Finding["category"];
  severity: Severity;
  pattern: RegExp;
  rationale: string;
  recommendation: string;
}

const LINE_RULES: RulePattern[] = [
  {
    ruleId: "SEC-001",
    title: "Hardcoded Cloud / API Credential",
    category: "Secrets",
    severity: "critical",
    pattern:
      /(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk_(live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----)/,
    rationale: "Committed tokens or private keys in source diffs can be harvested immediately from repository history.",
    recommendation: "Revoke the credential immediately and inject it via runtime environment secrets.",
  },
  {
    ruleId: "SEC-002",
    title: "Hardcoded Secret Literal Assignment",
    category: "Secrets",
    severity: "critical",
    pattern:
      /\b(api_?key|secret_?key|auth_?token|jwt_?secret|db_?password|webhook_?secret)\s*[:=]\s*["'`](?!your_|placeholder|example|test|mock|<)[A-Za-z0-9+/=._-]{10,}["'`]/i,
    rationale: "Inline literal secret assignments expose production credentials across branches and build logs.",
    recommendation: "Read sensitive secrets from `process.env` with startup validation.",
  },
  {
    ruleId: "SEC-003",
    title: "Interpolated SQL Query (Injection Sink)",
    category: "Injection",
    severity: "critical",
    pattern:
      /(\b(SELECT|INSERT|UPDATE|DELETE)\b[^`\r\n]*\$\{|["'][^"'\r\n]*\b(SELECT|INSERT|UPDATE|DELETE)\b[^"'\r\n]*["']\s*\+|\.\s*(query|execute)\s*\(\s*(`[^`]*\$\{|["'][^"']*["']\s*\+))/i,
    rationale: "Building SQL statements with template interpolation or string concatenation allows untrusted input to alter query structure.",
    recommendation: "Use parameterized bindings (`$1`, `?`) or a query builder.",
  },
  {
    ruleId: "SEC-004",
    title: "Dynamic Code / Shell Execution Sink",
    category: "Injection",
    severity: "critical",
    pattern: /\b(eval\s*\(|new\s+Function\s*\(|(exec|execSync)\s*\(\s*(`[^`]*\$\{|[a-zA-Z_$][\w$.]*\s*\+|req\.))/,
    rationale: "Passing unvalidated variables into `eval`, `Function`, or shell `exec` enables arbitrary code or command execution.",
    recommendation: "Replace `exec` with `execFile`/`spawn` using fixed argument arrays and eliminate dynamic `eval`.",
  },
  {
    ruleId: "SEC-005",
    title: "Unsafe HTML / DOM Sink (XSS Risk)",
    category: "XSS & DOM",
    severity: "warning",
    pattern: /(dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()/,
    rationale: "Injecting raw markup strings without sanitization creates cross-site scripting vulnerabilities.",
    recommendation: "Render text nodes directly or sanitize HTML through DOMPurify before rendering.",
  },
  {
    ruleId: "SEC-006",
    title: "Weak TLS / Permissive CORS Setting",
    category: "Auth & Transport",
    severity: "warning",
    pattern: /(rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']0["']|origin\s*:\s*["']\*["'])/,
    rationale: "Disabling certificate verification or allowing wildcard origins weakens transport and session boundaries.",
    recommendation: "Keep TLS certificate validation enabled and restrict CORS origins to explicit allowlists.",
  },
  {
    ruleId: "QUAL-001",
    title: "Debug Statement in Application Diff",
    category: "Maintainability",
    severity: "info",
    pattern: /\b(debugger;|console\.debug\(|console\.log\([^)]*(password|token|secret|req\.body))/i,
    rationale: "Leftover debug statements can leak sensitive payloads into production logs or interrupt execution.",
    recommendation: "Remove temporary debugging calls or redact sensitive fields via structured logging.",
  },
];

/**
 * Parses a unified Git patch string into structured diff lines with old/new line numbers.
 */
export function parseUnifiedPatch(patch: string): DiffLine[] {
  if (!patch) return [];
  const rawLines = patch.split(/\r?\n/);
  const lines: DiffLine[] = [];
  let oldCursor = 0;
  let newCursor = 0;

  for (const raw of rawLines) {
    const hunkMatch = raw.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/);
    if (hunkMatch) {
      oldCursor = parseInt(hunkMatch[1], 10);
      newCursor = parseInt(hunkMatch[2], 10);
      lines.push({
        kind: "hunk",
        oldLine: null,
        newLine: null,
        content: raw,
      });
      continue;
    }

    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      lines.push({
        kind: "add",
        oldLine: null,
        newLine: newCursor,
        content: raw.slice(1),
      });
      newCursor += 1;
    } else if (raw.startsWith("-") && !raw.startsWith("---")) {
      lines.push({
        kind: "del",
        oldLine: oldCursor,
        newLine: null,
        content: raw.slice(1),
      });
      oldCursor += 1;
    } else if (raw.startsWith("\\ No newline")) {
      continue;
    } else {
      lines.push({
        kind: "context",
        oldLine: oldCursor || null,
        newLine: newCursor || null,
        content: raw.startsWith(" ") ? raw.slice(1) : raw,
      });
      if (oldCursor) oldCursor += 1;
      if (newCursor) newCursor += 1;
    }
  }

  return lines;
}

/**
 * Splits a full raw `git diff` string (multi-file) into RawFileDiff entries.
 */
export function parseRawGitDiff(rawDiff: string): RawFileDiff[] {
  const chunks = rawDiff.split(/^diff --git /m).filter((c) => c.trim().length > 0);
  if (chunks.length === 0 && rawDiff.includes("@@")) {
    const lines = rawDiff.split(/\r?\n/);
    const additions = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    const deletions = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
    return [
      {
        filename: "pasted-changes.ts",
        status: "modified",
        additions,
        deletions,
        patch: rawDiff,
      },
    ];
  }

  return chunks.map((chunk) => {
    const lines = chunk.split(/\r?\n/);
    const firstLine = lines[0] || "";
    const fileMatch = firstLine.match(/b\/(.+)$/);
    const plusLine = lines.find((l) => l.startsWith("+++ b/"));
    const filename = plusLine ? plusLine.replace("+++ b/", "").trim() : fileMatch?.[1]?.trim() || "unknown.ts";

    const hunkIdx = lines.findIndex((l) => l.startsWith("@@"));
    const patch = hunkIdx >= 0 ? lines.slice(hunkIdx).join("\n") : "";
    const additions = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    const deletions = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;

    return {
      filename,
      status: chunk.includes("new file mode") ? "added" : chunk.includes("deleted file mode") ? "removed" : "modified",
      additions,
      deletions,
      patch,
    };
  });
}

function computeRiskScore(findings: Finding[]): {
  riskScore: number;
  riskTier: ReviewReport["riskTier"];
  counts: ReviewReport["counts"];
} {
  let critical = 0;
  let warning = 0;
  let info = 0;

  for (const f of findings) {
    if (f.severity === "critical") critical += 1;
    else if (f.severity === "warning") warning += 1;
    else info += 1;
  }

  const rawScore = critical * 30 + warning * 12 + info * 4;
  const riskScore = Math.min(100, rawScore);
  const riskTier: ReviewReport["riskTier"] =
    riskScore >= 70 ? "Critical" : riskScore >= 40 ? "High" : riskScore >= 15 ? "Elevated" : "Low";

  return {
    riskScore,
    riskTier,
    counts: { critical, warning, info },
  };
}

/**
 * Runs deterministic static security and architecture checks across parsed PR files.
 */
export function scanPullRequestFiles(
  pr: PullRequestSummary,
  rawFiles: RawFileDiff[]
): ReviewReport {
  let findingCounter = 1;
  const allFindings: Finding[] = [];

  const scannedFiles: ScannedFile[] = rawFiles.map((rf) => {
    const lines = parseUnifiedPatch(rf.patch);
    const fileFindings: Finding[] = [];
    const addedLines = lines.filter((l) => l.kind === "add");
    const addedText = addedLines.map((l) => l.content).join("\n");

    // 1. Line-level security & quality rules on newly added lines
    for (const ln of addedLines) {
      for (const rule of LINE_RULES) {
        if (rule.pattern.test(ln.content)) {
          const item: Finding = {
            id: `F-${String(findingCounter++).padStart(3, "0")}`,
            ruleId: rule.ruleId,
            title: rule.title,
            category: rule.category,
            severity: rule.severity,
            file: rf.filename,
            line: ln.newLine ?? 1,
            snippet: ln.content.trim(),
            rationale: rule.rationale,
            recommendation: rule.recommendation,
          };
          fileFindings.push(item);
          allFindings.push(item);
        }
      }
    }

    // 2. File-level check: webhook routes lacking signature verification
    if (
      /(webhook|hooks)/i.test(rf.filename + " " + addedText) &&
      /app\.(post|use)\s*\(/i.test(addedText) &&
      !/(timingSafeEqual|createHmac|verifySignature|constructEvent)/i.test(addedText)
    ) {
      const firstAdded = addedLines[0]?.newLine ?? 1;
      const item: Finding = {
        id: `F-${String(findingCounter++).padStart(3, "0")}`,
        ruleId: "SEC-007",
        title: "Webhook Handler Missing Signature Verification",
        category: "Auth & Transport",
        severity: "warning",
        file: rf.filename,
        line: firstAdded,
        snippet: addedLines.find((l) => /app\.(post|use)/.test(l.content))?.content.trim() || rf.filename,
        rationale: "Unverified webhook routes accept spoofed payloads from arbitrary external senders.",
        recommendation: "Verify the request HMAC signature using `crypto.timingSafeEqual` over the raw body.",
      };
      fileFindings.push(item);
      allFindings.push(item);
    }

    // 3. Architecture / Complexity check: oversized single-file diff or deep nesting
    const deeplyNested = addedLines.find((l) => /^\s{12,}(if|for|while|switch)\b/.test(l.content));
    if (deeplyNested) {
      const item: Finding = {
        id: `F-${String(findingCounter++).padStart(3, "0")}`,
        ruleId: "ARCH-001",
        title: "Deep Control-Flow Nesting Introduced",
        category: "Maintainability",
        severity: "info",
        file: rf.filename,
        line: deeplyNested.newLine ?? 1,
        snippet: deeplyNested.content.trim(),
        rationale: "Deeply nested branching increases review cognitive load and hides edge-case bugs.",
        recommendation: "Refactor nested conditionals with early returns or dedicated helper functions.",
      };
      fileFindings.push(item);
      allFindings.push(item);
    }

    if (rf.additions > 150) {
      const item: Finding = {
        id: `F-${String(findingCounter++).padStart(3, "0")}`,
        ruleId: "ARCH-002",
        title: "High Diff Churn in Single File",
        category: "Maintainability",
        severity: "info",
        file: rf.filename,
        line: addedLines[0]?.newLine ?? 1,
        snippet: `+${rf.additions} / -${rf.deletions} lines changed`,
        rationale: "Large single-file changes slow down thorough peer review and increase regression surface.",
        recommendation: "Consider splitting independent helpers or UI blocks into smaller focused modules.",
      };
      fileFindings.push(item);
      allFindings.push(item);
    }

    return {
      ...rf,
      lines,
      findings: fileFindings,
    };
  });

  const { riskScore, riskTier, counts } = computeRiskScore(allFindings);

  return {
    id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    pr,
    riskScore,
    riskTier,
    counts,
    files: scannedFiles,
    findings: allFindings,
  };
}

export const BUILTIN_SAMPLE_PRS: Array<{
  id: string;
  label: string;
  description: string;
  pr: PullRequestSummary;
  files: RawFileDiff[];
}> = [
  {
    id: "checkout-auth",
    label: "Checkout & Payment Refactor",
    description: "Exposes a leaked Stripe key, SQL interpolation, and unsafe dynamic evaluation.",
    pr: {
      source: "sample",
      title: "feat(billing): add customer invoice lookup & express checkout",
      repo: "acme-corp/commerce-api",
      prNumber: 418,
      author: "maya-chen",
      branchInfo: "feat/checkout-v2 -> main",
    },
    files: [
      {
        filename: "src/routes/checkout.ts",
        status: "modified",
        additions: 19,
        deletions: 3,
        patch: `@@ -12,6 +12,22 @@ import { db } from "../db";
 const router = express.Router();
+const STRIPE_SECRET_KEY = "${"sk_"}live_51N9xExampleTokenValue998877";
+
+router.post("/invoice/search", async (req, res) => {
+  const { email, discountExpr } = req.body;
+  console.log("Debug payload:", req.body);
+  const sql = \`SELECT id, total FROM invoices WHERE email = '\${email}'\`;
+  const rows = await db.query(sql);
+  const finalDiscount = discountExpr ? eval(discountExpr) : 0;
+  res.json({ rows, finalDiscount });
+});`,
      },
      {
        filename: "src/services/webhook.ts",
        status: "added",
        additions: 11,
        deletions: 0,
        patch: `@@ -0,0 +1,11 @@
+import express from "express";
+import { markOrderPaid } from "./orders";
+
+export function registerBillingWebhook(app: express.Express) {
+  app.post("/api/billing/webhook", async (req, res) => {
+    const event = req.body;
+    await markOrderPaid(event.orderId);
+    res.sendStatus(200);
+  });
+}`,
      },
    ],
  },
  {
    id: "admin-portal",
    label: "Admin Preview & Exporter",
    description: "Contains an XSS DOM sink, permissive TLS override, and shell command injection.",
    pr: {
      source: "sample",
      title: "fix(admin): render rich markdown release notes & export PDFs",
      repo: "acme-corp/internal-ops",
      prNumber: 192,
      author: "dev-patel",
      branchInfo: "fix/release-notes -> main",
    },
    files: [
      {
        filename: "src/components/ReleasePreview.tsx",
        status: "modified",
        additions: 10,
        deletions: 2,
        patch: `@@ -24,5 +24,13 @@ export function ReleasePreview({ rawHtml }: { rawHtml: string }) {
   return (
-    <pre className="text-sm">{rawHtml}</pre>
+    <div
+      className="prose"
+      dangerouslySetInnerHTML={{ __html: rawHtml }}
+    />
   );
 }`,
      },
      {
        filename: "server/pdfExporter.ts",
        status: "modified",
        additions: 12,
        deletions: 1,
        patch: `@@ -5,6 +5,17 @@ import https from "https";
+import { exec } from "child_process";
+
+const insecureAgent = new https.Agent({ rejectUnauthorized: false });
+
+export function exportReportPdf(reportName: string, cb: (err: Error | null) => void) {
+  exec(\`wkhtmltopdf https://internal.local/\${reportName} /tmp/out.pdf\`, (err) => {
+    cb(err);
+  });
+}`,
      },
    ],
  },
  {
    id: "clean-pr",
    label: "Parameterized Pagination PR (Clean)",
    description: "Well-structured parameterized DB query and early-return validation with zero vulnerabilities.",
    pr: {
      source: "sample",
      title: "perf(orders): add cursor pagination for order history endpoint",
      repo: "acme-corp/commerce-api",
      prNumber: 425,
      author: "liam-ortiz",
      branchInfo: "perf/cursor-orders -> main",
    },
    files: [
      {
        filename: "src/repositories/orderRepo.ts",
        status: "modified",
        additions: 14,
        deletions: 4,
        patch: `@@ -18,8 +18,18 @@ export async function listCustomerOrders(customerId: string, cursor?: string) {
-  const result = await db.query("SELECT * FROM orders ORDER BY created_at DESC LIMIT 100");
-  return result.rows;
+  if (!customerId) {
+    return [];
+  }
+  const limit = 25;
+  const result = await db.query(
+    "SELECT id, status, total_cents, created_at FROM orders WHERE customer_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2) ORDER BY created_at DESC LIMIT $3",
+    [customerId, cursor ?? null, limit]
+  );
+  return result.rows;
 }`,
      },
    ],
  },
];

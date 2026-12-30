import React, { useEffect, useRef, useState } from "react";
import { AiReviewSummary, ReviewReport, SamplePullRequest } from "./types.ts";
import DiffViewer from "./components/DiffViewer.tsx";
import FindingsSidebar from "./components/FindingsSidebar.tsx";
import {
  ShieldCheck,
  Search,
  FileCode2,
  GitPullRequest,
  History,
  Trash2,
  ExternalLink,
  AlertCircle,
} from "lucide-react";

interface HistoryItem {
  id: string;
  createdAt: string;
  pr: ReviewReport["pr"];
  riskScore: number;
  riskTier: ReviewReport["riskTier"];
  counts: ReviewReport["counts"];
}

export default function App() {
  const [samples, setSamples] = useState<SamplePullRequest[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [prUrl, setPrUrl] = useState("");
  const [showRawModal, setShowRawModal] = useState(false);
  const [rawDiff, setRawDiff] = useState("");
  const [rawTitle, setRawTitle] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  const [report, setReport] = useState<ReviewReport | null>(null);
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [aiReviewState, setAiReviewState] = useState<{
    reportId: string;
    summary: AiReviewSummary;
    modelUsed: string | null;
  } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiWarning, setAiWarning] = useState<string | null>(null);

  const didInitRef = useRef(false);
  const activeReportIdRef = useRef<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const refreshHistory = async () => {
    try {
      const res = await fetch("/api/reviews");
      const data = await res.json();
      if (Array.isArray(data.reviews)) setHistory(data.reviews);
    } catch {}
  };

  const resetAiState = () => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiLoading(false);
    setAiReviewState(null);
    setAiWarning(null);
  };

  const runScan = async (payload: Record<string, string>) => {
    setScanning(true);
    setScanError(null);
    resetAiState();

    try {
      const res = await fetch("/api/review/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        throw new Error(data.message || "Scan failed.");
      }
      const nextReport = data.report as ReviewReport;
      activeReportIdRef.current = nextReport.id;
      setReport(nextReport);
      setSelectedFile(nextReport.files[0]?.filename || "");
      setShowRawModal(false);
      refreshHistory();
    } catch (err: unknown) {
      setScanError(err instanceof Error ? err.message : "Could not scan PR.");
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;

    fetch("/api/samples")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.samples)) {
          setSamples(d.samples);
          if (d.samples[0]) {
            runScan({ sampleId: d.samples[0].id });
          }
        }
      })
      .catch(() => {});
    refreshHistory();
  }, []);

  const loadSavedReport = async (id: string) => {
    try {
      resetAiState();
      const res = await fetch(`/api/reviews/${id}`);
      const data = await res.json();
      if (data.report) {
        activeReportIdRef.current = data.report.id;
        setReport(data.report);
        setSelectedFile(data.report.files[0]?.filename || "");
        setShowHistory(false);
      }
    } catch {}
  };

  const deleteSavedReport = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await fetch(`/api/reviews/${id}`, { method: "DELETE" });
    refreshHistory();
  };

  const runAiReview = async () => {
    if (!report) return;
    const targetReport = report;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setAiLoading(true);
    setAiWarning(null);

    try {
      const res = await fetch("/api/review/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          pr: targetReport.pr,
          riskScore: targetReport.riskScore,
          riskTier: targetReport.riskTier,
          findings: targetReport.findings,
          files: targetReport.files.slice(0, 6).map((f) => ({
            filename: f.filename,
            status: f.status,
            patch: f.patch.slice(0, 3000),
          })),
        }),
      });
      const data = await res.json();
      if (activeReportIdRef.current !== targetReport.id) return;

      if (data.error === "GEMINI_API_KEY_MISSING" && data.fallbackSummary) {
        setAiWarning("GEMINI_API_KEY is unset in .env; showing offline remediation template.");
        setAiReviewState({
          reportId: targetReport.id,
          summary: data.fallbackSummary,
          modelUsed: null,
        });
      } else if (res.ok && data.aiReview) {
        setAiReviewState({
          reportId: targetReport.id,
          summary: data.aiReview,
          modelUsed: data.modelUsed || "gemini",
        });
      } else {
        throw new Error(data.message || "AI review failed.");
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (activeReportIdRef.current !== targetReport.id) return;
      setAiWarning(err instanceof Error ? err.message : "AI review failed.");
    } finally {
      if (activeReportIdRef.current === targetReport.id) {
        setAiLoading(false);
      }
    }
  };

  const aiReview = report && aiReviewState?.reportId === report.id ? aiReviewState.summary : null;
  const aiModelUsed = report && aiReviewState?.reportId === report.id ? aiReviewState.modelUsed : null;

  const activeFileObj = report?.files.find((f) => f.filename === selectedFile) ?? report?.files[0] ?? null;

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-900 flex flex-col">
      {/* Obsidian Top Navigation & PR Scanner Bar */}
      <header className="bg-slate-900 text-white border-b border-slate-800 px-4 sm:px-6 py-3.5 sticky top-0 z-40">
        <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-500 text-white flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base font-bold tracking-tight leading-none">
                  Diff<span className="text-indigo-400">Guard</span>
                </h1>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  GitHub PR Security &amp; Architecture Reviewer
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>History ({history.length})</span>
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (prUrl.trim()) runScan({ prUrl });
            }}
            className="flex-1 max-w-2xl flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Paste GitHub PR, commit, or repo URL (owner/repo)"
                value={prUrl}
                onChange={(e) => setPrUrl(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-indigo-400 font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={scanning || !prUrl.trim()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer shrink-0"
            >
              {scanning ? "Scanning..." : "Scan PR"}
            </button>
            <button
              type="button"
              onClick={() => setShowRawModal((v) => !v)}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer shrink-0"
            >
              Paste Diff
            </button>
          </form>

          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer shrink-0"
          >
            <History className="w-3.5 h-3.5" />
            <span>History ({history.length})</span>
          </button>
        </div>

        {/* Sample PR Presets */}
        <div className="max-w-[1440px] mx-auto mt-3 pt-2.5 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 text-[11px] font-semibold uppercase tracking-wider">
            Sample PRs:
          </span>
          {samples.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => runScan({ sampleId: s.id })}
              className="px-2.5 py-1 rounded-md bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium cursor-pointer transition-colors"
              title={s.description}
            >
              {s.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {scanError && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{scanError}</span>
          </div>
        )}

        {/* Paste Raw Diff Panel */}
        {showRawModal && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Paste Unified Git Diff</h2>
              <button
                type="button"
                onClick={() => setShowRawModal(false)}
                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            <input
              type="text"
              placeholder="Optional review title"
              value={rawTitle}
              onChange={(e) => setRawTitle(e.target.value)}
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <textarea
              rows={8}
              placeholder="Paste output from `git diff` here..."
              value={rawDiff}
              onChange={(e) => setRawDiff(e.target.value)}
              className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50"
            />
            <button
              type="button"
              disabled={!rawDiff.trim() || scanning}
              onClick={() => runScan({ rawDiff, customTitle: rawTitle })}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              Analyze Diff
            </button>
          </div>
        )}

        {/* History Drawer */}
        {showHistory && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Recent Scan History
              </h2>
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            {history.length === 0 ? (
              <p className="text-xs text-slate-500">No scans saved yet.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {history.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => loadSavedReport(item.id)}
                    className="p-3 rounded-lg border border-slate-200 hover:border-indigo-400 cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{item.pr.title}</p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        {item.pr.repo} · Risk {item.riskScore}/100
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => deleteSavedReport(item.id, e)}
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Delete scan"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {report && (
          <>
            {/* Active PR Metadata Header */}
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <GitPullRequest className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 truncate">{report.pr.title}</h2>
                    {report.pr.url && (
                      <a
                        href={report.pr.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline"
                      >
                        <span>GitHub</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    {report.pr.repo}
                    {report.pr.prNumber ? `#${report.pr.prNumber}` : ""} · by {report.pr.author}
                    {report.pr.branchInfo ? ` · ${report.pr.branchInfo}` : ""}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500 shrink-0">
                {report.files.length} changed {report.files.length === 1 ? "file" : "files"}
              </span>
            </div>

            {/* 3-Pane Review Workspace */}
            <div className="grid gap-4 lg:grid-cols-12 items-start">
              {/* Left File Tree */}
              <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-3 shadow-xs space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                  Changed Files
                </h3>
                <div className="space-y-1">
                  {report.files.map((f) => {
                    const active = activeFileObj?.filename === f.filename;
                    return (
                      <button
                        key={f.filename}
                        type="button"
                        onClick={() => setSelectedFile(f.filename)}
                        className={`w-full text-left p-2 rounded-lg text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                          active ? "bg-indigo-50 border border-indigo-300 text-indigo-900" : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileCode2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="font-mono text-[11px] truncate">{f.filename}</span>
                        </div>
                        {f.findings.length > 0 && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 shrink-0">
                            {f.findings.length}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Center Diff Viewer */}
              <div className="lg:col-span-6">
                <DiffViewer
                  file={activeFileObj}
                  remediations={aiReview?.remediations ?? []}
                  diffSuggestions={aiReview?.diffSuggestions ?? []}
                />
              </div>

              {/* Right Audit & AI Panel */}
              <div className="lg:col-span-3">
                <FindingsSidebar
                  report={report}
                  aiReview={aiReview}
                  aiModelUsed={aiModelUsed}
                  aiLoading={aiLoading}
                  aiWarning={aiWarning}
                  onSelectFile={(fn) => setSelectedFile(fn)}
                  onRunAiReview={runAiReview}
                />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

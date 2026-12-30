import React, { useState } from "react";
import { AiReviewSummary, ReviewReport, Severity } from "../types.ts";
import { Sparkles, Download, CheckCircle2, AlertTriangle } from "lucide-react";

interface FindingsSidebarProps {
  report: ReviewReport;
  aiReview: AiReviewSummary | null;
  aiModelUsed: string | null;
  aiLoading: boolean;
  aiWarning: string | null;
  onSelectFile: (filename: string) => void;
  onRunAiReview: () => void;
}

export default function FindingsSidebar({
  report,
  aiReview,
  aiModelUsed,
  aiLoading,
  aiWarning,
  onSelectFile,
  onRunAiReview,
}: FindingsSidebarProps) {
  const [filter, setFilter] = useState<"all" | Severity>("all");

  const visibleFindings =
    filter === "all" ? report.findings : report.findings.filter((f) => f.severity === filter);

  const scoreTone =
    report.riskScore >= 70
      ? "text-rose-700 bg-rose-50 border-rose-200"
      : report.riskScore >= 40
      ? "text-amber-800 bg-amber-50 border-amber-200"
      : report.riskScore >= 15
      ? "text-sky-800 bg-sky-50 border-sky-200"
      : "text-emerald-800 bg-emerald-50 border-emerald-200";

  const exportMarkdown = () => {
    const md = [
      `# DiffGuard Security Review: ${report.pr.title}`,
      `- **Repo:** ${report.pr.repo}`,
      `- **Author:** ${report.pr.author}`,
      `- **Risk Score:** ${report.riskScore}/100 (${report.riskTier})`,
      `- **Findings:** ${report.counts.critical} Critical, ${report.counts.warning} Warning, ${report.counts.info} Info`,
      "",
      ...(aiReview
        ? [
            `## AI Verdict: ${aiReview.executiveVerdict.toUpperCase()}`,
            aiReview.summary,
            "",
            ...(aiReview.diffSuggestions?.length
              ? [
                  "### AI Diff Suggestions",
                  ...aiReview.diffSuggestions.map(
                    (s) =>
                      `- **${s.title}** (\`${s.file}:${s.line}\`): ${s.explanation}\n  - Verify: ${s.verificationSteps}`
                  ),
                  "",
                ]
              : []),
          ]
        : []),
      "## Findings",
      ...(report.findings.length === 0
        ? ["No security or maintainability issues detected."]
        : report.findings.map(
            (f) =>
              `### [${f.severity.toUpperCase()}] ${f.ruleId}: ${f.title}\n- **Location:** \`${f.file}:${f.line}\`\n- **Issue:** ${f.rationale}\n- **Recommendation:** ${f.recommendation}\n`
          )),
    ].join("\n");

    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `diffguard-${report.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="space-y-4">
      {/* Risk Score Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            PR Risk Score
          </span>
          <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${scoreTone}`}>
            {report.riskTier}
          </span>
        </div>

        <div className="flex items-baseline gap-1.5">
          <span className="text-3xl font-extrabold text-slate-900 font-mono">{report.riskScore}</span>
          <span className="text-xs text-slate-500 font-mono">/ 100</span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
            <span className="block text-sm font-bold text-rose-700 font-mono">{report.counts.critical}</span>
            <span className="text-[10px] font-semibold text-rose-600 uppercase">Critical</span>
          </div>
          <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
            <span className="block text-sm font-bold text-amber-800 font-mono">{report.counts.warning}</span>
            <span className="text-[10px] font-semibold text-amber-700 uppercase">Warning</span>
          </div>
          <div className="p-2 rounded-lg bg-sky-50 border border-sky-200">
            <span className="block text-sm font-bold text-sky-800 font-mono">{report.counts.info}</span>
            <span className="text-[10px] font-semibold text-sky-700 uppercase">Info</span>
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            disabled={aiLoading}
            onClick={onRunAiReview}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{aiLoading ? "Analyzing..." : "AI Patch Review"}</span>
          </button>
          <button
            type="button"
            onClick={exportMarkdown}
            className="inline-flex items-center justify-center gap-1 py-2 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
            title="Export Markdown Audit"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* AI Review Verdict */}
      {aiWarning && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{aiWarning}</span>
        </div>
      )}

      {aiReview && (
        <div className="bg-slate-900 text-white rounded-xl p-4 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
              AI Verdict: {aiReview.executiveVerdict.replace("_", " ")}
            </span>
            {aiModelUsed && <span className="text-[10px] font-mono text-slate-400">{aiModelUsed}</span>}
          </div>
          <p className="text-xs text-slate-200 leading-relaxed">{aiReview.summary}</p>
          {aiReview.diffSuggestions && aiReview.diffSuggestions.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 block">
                AI Suggestions ({aiReview.diffSuggestions.length})
              </span>
              {aiReview.diffSuggestions.map((s, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectFile(s.file)}
                  className="w-full text-left px-2 py-1.5 rounded bg-slate-800/80 hover:bg-slate-800 text-[11px] text-slate-100 cursor-pointer flex items-center justify-between gap-2"
                >
                  <span className="truncate font-medium">{s.title}</span>
                  <span className="font-mono text-[10px] text-indigo-300 shrink-0">L{s.line}</span>
                </button>
              ))}
            </div>
          )}
          {aiReview.architectureNotes.length > 0 && (
            <ul className="pt-2 border-t border-slate-800 space-y-1 text-[11px] text-slate-300 list-disc pl-4">
              {aiReview.architectureNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Findings List */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Findings ({visibleFindings.length})
          </span>
          <div className="flex gap-1">
            {(["all", "critical", "warning", "info"] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setFilter(lvl)}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold capitalize cursor-pointer ${
                  filter === lvl ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        {visibleFindings.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 flex flex-col items-center gap-1.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span>No findings match this filter.</span>
          </div>
        ) : (
          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {visibleFindings.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onSelectFile(f.file)}
                className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/40 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                      f.severity === "critical"
                        ? "bg-rose-100 text-rose-700"
                        : f.severity === "warning"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-sky-100 text-sky-700"
                    }`}
                  >
                    {f.ruleId}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">L{f.line}</span>
                </div>
                <p className="text-xs font-semibold text-slate-900 leading-snug">{f.title}</p>
                <p className="text-[11px] font-mono text-slate-500 truncate">{f.file}</p>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

import React from "react";
import { AiDiffSuggestion, AiRemediation, Finding, ScannedFile } from "../types.ts";
import { AlertOctagon, AlertTriangle, Info, Sparkles, CheckCircle2 } from "lucide-react";

interface DiffViewerProps {
  file: ScannedFile | null;
  remediations: AiRemediation[];
  diffSuggestions?: AiDiffSuggestion[];
}

function AiPatchBlock({
  label,
  explanation,
  suggestedPatch,
  verificationSteps,
}: {
  label: string;
  explanation: string;
  suggestedPatch: string;
  verificationSteps: string;
}) {
  return (
    <div className="p-2.5 rounded-md bg-white border border-indigo-200 space-y-1.5 font-sans">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-700">
        <Sparkles className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </div>
      <p className="text-xs text-slate-700">{explanation}</p>
      <pre className="p-2 rounded bg-slate-900 text-slate-100 text-[11px] overflow-x-auto">
        {suggestedPatch}
      </pre>
      <p className="text-[11px] text-slate-500">
        <strong>Verify:</strong> {verificationSteps}
      </p>
    </div>
  );
}

function severityStyles(sev: Finding["severity"]): {
  border: string;
  bg: string;
  badge: string;
  Icon: typeof AlertOctagon;
} {
  if (sev === "critical") {
    return {
      border: "border-rose-300",
      bg: "bg-rose-50/90",
      badge: "bg-rose-600 text-white",
      Icon: AlertOctagon,
    };
  }
  if (sev === "warning") {
    return {
      border: "border-amber-300",
      bg: "bg-amber-50/90",
      badge: "bg-amber-600 text-white",
      Icon: AlertTriangle,
    };
  }
  return {
    border: "border-sky-300",
    bg: "bg-sky-50/90",
    badge: "bg-sky-600 text-white",
    Icon: Info,
  };
}

export default function DiffViewer({ file, remediations, diffSuggestions = [] }: DiffViewerProps) {
  if (!file) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        Select a changed file to inspect its diff and inline findings.
      </div>
    );
  }

  const findingsByLine = new Map<number, Finding[]>();
  for (const f of file.findings) {
    const bucket = findingsByLine.get(f.line) || [];
    bucket.push(f);
    findingsByLine.set(f.line, bucket);
  }

  const remByFinding = new Map<string, AiRemediation>();
  for (const r of remediations) {
    remByFinding.set(r.findingId, r);
  }

  const fileSuggestions = diffSuggestions.filter((s) => s.file === file.filename);
  const renderedNewLines = new Set<number>(
    file.lines
      .filter((ln) => (ln.kind === "add" || ln.kind === "context") && ln.newLine !== null)
      .map((ln) => ln.newLine as number)
  );
  const suggestionsByLine = new Map<number, AiDiffSuggestion[]>();
  const topSuggestions: AiDiffSuggestion[] = [];
  for (const s of fileSuggestions) {
    if (renderedNewLines.has(s.line)) {
      const bucket = suggestionsByLine.get(s.line) || [];
      bucket.push(s);
      suggestionsByLine.set(s.line, bucket);
    } else {
      topSuggestions.push(s);
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-mono font-semibold text-slate-900 truncate">{file.filename}</span>
          <span className="text-[11px] uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold">
            {file.status}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono shrink-0">
          <span className="text-emerald-700 font-semibold">+{file.additions}</span>
          <span className="text-rose-600 font-semibold">-{file.deletions}</span>
          {file.findings.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full font-sans font-semibold">
              <CheckCircle2 className="w-3 h-3" />
              Clean
            </span>
          ) : (
            <span className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full font-sans font-semibold">
              {file.findings.length} {file.findings.length === 1 ? "issue" : "issues"}
            </span>
          )}
        </div>
      </div>

      {topSuggestions.length > 0 && (
        <div className="p-3 bg-indigo-50/50 border-b border-indigo-100 space-y-2">
          {topSuggestions.map((s, idx) => (
            <AiPatchBlock
              key={idx}
              label={`AI Suggestion · ${s.title} (L${s.line})`}
              explanation={s.explanation}
              suggestedPatch={s.suggestedPatch}
              verificationSteps={s.verificationSteps}
            />
          ))}
        </div>
      )}

      {file.lines.length === 0 ? (
        <div className="p-6 text-xs text-slate-500 italic">
          No textual patch available for this file (binary or large diff omitted by GitHub).
        </div>
      ) : (
        <div className="overflow-x-auto text-xs font-mono leading-5">
          {file.lines.map((ln, idx) => {
            const lineFindings = ln.kind === "add" && ln.newLine ? findingsByLine.get(ln.newLine) || [] : [];
            const lineSuggestions =
              (ln.kind === "add" || ln.kind === "context") && ln.newLine
                ? suggestionsByLine.get(ln.newLine) || []
                : [];
            const rowClass =
              ln.kind === "hunk"
                ? "bg-slate-100 text-slate-500"
                : ln.kind === "add"
                ? "bg-emerald-50/70 text-slate-900"
                : ln.kind === "del"
                ? "bg-rose-50/70 text-rose-900"
                : "bg-white text-slate-700";

            const prefix = ln.kind === "add" ? "+" : ln.kind === "del" ? "-" : ln.kind === "hunk" ? "" : " ";

            return (
              <React.Fragment key={idx}>
                <div className={`flex items-start border-b border-slate-100/80 ${rowClass}`}>
                  <span className="w-11 shrink-0 px-2 py-0.5 text-right text-[11px] text-slate-400 select-none border-r border-slate-200/70">
                    {ln.oldLine ?? ""}
                  </span>
                  <span className="w-11 shrink-0 px-2 py-0.5 text-right text-[11px] text-slate-400 select-none border-r border-slate-200/70">
                    {ln.newLine ?? ""}
                  </span>
                  <span className="w-5 shrink-0 text-center py-0.5 select-none font-bold opacity-70">{prefix}</span>
                  <pre className="flex-1 min-w-0 py-0.5 pr-4 whitespace-pre-wrap break-words">{ln.content}</pre>
                </div>

                {lineFindings.map((f) => {
                  const st = severityStyles(f.severity);
                  const Icon = st.Icon;
                  const aiRem = remByFinding.get(f.id);
                  return (
                    <div
                      key={f.id}
                      className={`m-2.5 rounded-lg border ${st.border} ${st.bg} p-3 font-sans space-y-2`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Icon className="w-4 h-4 text-slate-800 shrink-0" />
                          <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${st.badge}`}>
                            {f.severity}
                          </span>
                          <span className="text-[11px] font-mono text-slate-600">{f.ruleId}</span>
                          <span className="text-xs font-bold text-slate-900">{f.title}</span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500">
                          {f.id} · L{f.line}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">{f.rationale}</p>
                      <p className="text-xs text-slate-800">
                        <strong>Fix:</strong> {f.recommendation}
                      </p>

                      {aiRem && (
                        <div className="mt-2">
                          <AiPatchBlock
                            label="AI Remediation Patch"
                            explanation={aiRem.explanation}
                            suggestedPatch={aiRem.suggestedPatch}
                            verificationSteps={aiRem.verificationSteps}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}

                {lineSuggestions.map((s, sIdx) => (
                  <div key={`sug-${idx}-${sIdx}`} className="m-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5">
                    <AiPatchBlock
                      label={`AI Suggestion · ${s.title}`}
                      explanation={s.explanation}
                      suggestedPatch={s.suggestedPatch}
                      verificationSteps={s.verificationSteps}
                    />
                  </div>
                ))}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}

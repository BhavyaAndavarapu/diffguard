export type Severity = "critical" | "warning" | "info";

export type RuleCategory =
  | "Secrets"
  | "Injection"
  | "XSS & DOM"
  | "Auth & Transport"
  | "Maintainability";

export interface DiffLine {
  kind: "context" | "add" | "del" | "hunk";
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface Finding {
  id: string;
  ruleId: string;
  title: string;
  category: RuleCategory;
  severity: Severity;
  file: string;
  line: number;
  snippet: string;
  rationale: string;
  recommendation: string;
}

export interface ScannedFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
  lines: DiffLine[];
  findings: Finding[];
}

export interface PullRequestSummary {
  source: "github" | "sample" | "raw";
  title: string;
  repo: string;
  prNumber?: number;
  author: string;
  url?: string;
  branchInfo?: string;
}

export interface ReviewReport {
  id: string;
  createdAt: string;
  pr: PullRequestSummary;
  riskScore: number;
  riskTier: "Low" | "Elevated" | "High" | "Critical";
  counts: {
    critical: number;
    warning: number;
    info: number;
  };
  files: ScannedFile[];
  findings: Finding[];
}

export interface AiRemediation {
  findingId: string;
  explanation: string;
  suggestedPatch: string;
  verificationSteps: string;
}

export interface AiDiffSuggestion {
  file: string;
  line: number;
  title: string;
  explanation: string;
  suggestedPatch: string;
  verificationSteps: string;
}

export interface AiReviewSummary {
  executiveVerdict: "approve" | "request_changes" | "comment";
  summary: string;
  remediations: AiRemediation[];
  diffSuggestions?: AiDiffSuggestion[];
  architectureNotes: string[];
}

export interface SamplePullRequest {
  id: string;
  label: string;
  repo: string;
  title: string;
  author: string;
  description: string;
}

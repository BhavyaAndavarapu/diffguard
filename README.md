<div align="center">

# DiffGuard — Automated GitHub PR Security & Architecture Reviewer

Full-stack Pull Request security scanner, risk scorer, and AI remediation assistant built with **React 19, TypeScript, Express, Tailwind CSS, and Google Gemini**.

[![React 19](https://img.shields.io/badge/React-19-0f172a?style=for-the-badge&logo=react&logoColor=61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-4.21-0d9488?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4.1-0284c7?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Gemini AI](https://img.shields.io/badge/Google%20Gemini-AI%20Patches-4f46e5?style=for-the-badge&logo=googlegemini&logoColor=white)](https://ai.google.dev/)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Render-16a34a?style=for-the-badge&logo=render&logoColor=white)](https://diffguard-liz0.onrender.com)

**Live Demo:** [https://diffguard-liz0.onrender.com](https://diffguard-liz0.onrender.com)

</div>

---

## Screenshots

### 1. Deterministic Security Scan & Inline Findings (`100 / 100 Critical`)
Scans newly added diff hunks for leaked credentials (`SEC-001`), debug payload leaks (`QUAL-001`), SQL injection sinks (`SEC-003`), dynamic code execution (`SEC-004`), and unverified webhook routes (`SEC-007`), displaying inline callouts and Gemini remediation patches.

![DiffGuard Security Scan & Inline Findings](.github/screenshots/pr-security-audit.png)

### 2. Contextual AI Remediation Patches (`54 / 100 High`)
Highlights DOM XSS sinks (`dangerouslySetInnerHTML`), insecure TLS flags, and command execution risks, then generates copyable replacement snippets (e.g., `DOMPurify.sanitize`) and verification steps.

![DiffGuard AI Remediation Patch](.github/screenshots/ai-remediation-patch.png)

### 3. Clean PR Review & Proactive Diff Suggestions (`0 / 100 Low`)
When static security checks pass cleanly (`0` findings), **AI Patch Review** inspects the diff hunks directly to suggest edge-case validation, indexing, and API design improvements inline.

![DiffGuard Clean PR Suggestions](.github/screenshots/clean-pr-suggestions.png)

---

## Key Capabilities

- **Multi-Source Diff Ingestion:** Paste a public GitHub **PR URL** (`https://github.com/owner/repo/pull/123` or `owner/repo#123`), **commit URL** (`.../commit/<sha>`), **repository URL** (`https://github.com/owner/repo` — scans its latest PR or latest commit), paste raw `git diff` output, or test three built-in sample PRs.
- **Deterministic Zero-LLM Rule Engine:** Fast static inspection before any AI call, with weighted `0–100` risk scoring (`critical × 30 + warning × 12 + info × 4`, capped at `100`).
- **Gemini AI Patch & Verdict Engine:** Structured JSON output via `@google/genai` with automatic model fallback (`gemini-3-flash-preview` → `gemini-3.1-flash-lite` → `gemini-2.5-flash`) and offline template fallback when `GEMINI_API_KEY` is unset.
- **Audit History & Markdown Export:** Persists the latest 20 scans in `.data/reviews.json` and exports downloadable `.md` security audit reports.
- **GitHub Webhook Receiver:** `POST /api/webhook/github` listens for `pull_request` (`opened` / `synchronize`) events with `HMAC-SHA256` verification via `GITHUB_WEBHOOK_SECRET`.

---

## Deterministic Rule Set

| Rule ID | Category | Severity | What It Detects |
| :--- | :--- | :--- | :--- |
| `SEC-001` | Secrets | Critical | Hardcoded AWS, GitHub, Stripe, Google API keys, or private keys |
| `SEC-002` | Secrets | Critical | Inline literal assignments to `api_key`, `secret_key`, `jwt_secret`, `db_password`, etc. |
| `SEC-003` | Injection | Critical | Interpolated or concatenated SQL queries (`SELECT`/`INSERT`/`UPDATE`/`DELETE`) |
| `SEC-004` | Injection | Critical | Dynamic `eval()`, `new Function()`, or interpolated shell `exec()`/`execSync()` |
| `SEC-005` | XSS & DOM | Warning | `dangerouslySetInnerHTML`, `.innerHTML =`, `document.write()` |
| `SEC-006` | Auth & Transport | Warning | `rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED="0"`, wildcard CORS (`*`) |
| `SEC-007` | Auth & Transport | Warning | Webhook routes (`app.post`/`app.use`) missing HMAC / `timingSafeEqual` verification |
| `QUAL-001` | Maintainability | Info | `debugger;` or sensitive `console.log`/`console.debug` payloads |
| `ARCH-001` | Maintainability | Info | Deep control-flow nesting (`12+` spaces indentation on branch statements) |
| `ARCH-002` | Maintainability | Info | High single-file diff churn (`> 150` added lines) |

---

## Project Structure

```text
diffguard/
├── .github/
│   └── screenshots/
│       ├── ai-remediation-patch.png
│       ├── clean-pr-suggestions.png
│       └── pr-security-audit.png
├── src/
│   ├── components/
│   │   ├── DiffViewer.tsx
│   │   └── FindingsSidebar.tsx
│   ├── engine/
│   │   └── scanner.ts
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   └── types.ts
├── server.ts
├── render.yaml
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/samples` | Lists built-in sample Pull Requests |
| `POST` | `/api/review/scan` | Scans a `sampleId`, `prUrl` (PR/commit/repo), or `rawDiff` |
| `POST` | `/api/review/ai` | Generates Gemini executive verdict, patches, and diff suggestions |
| `GET` | `/api/reviews` | Lists persisted scan history summaries |
| `GET` / `DELETE` | `/api/reviews/:id` | Fetches or deletes a specific saved review report |
| `POST` | `/api/webhook/github` | Receives GitHub `pull_request` webhooks with optional `HMAC-SHA256` check |

---

## Local Setup

1. **Install dependencies:**

```bash
npm install
```

2. **Configure environment variables (`.env`):**

```env
GEMINI_API_KEY=your_gemini_api_key_here
# Optional: raises GitHub API rate limit from 60/hr to 5000/hr and enables private repo reads
# GITHUB_TOKEN=ghp_your_token_here
# Optional: enables HMAC-SHA256 verification on POST /api/webhook/github
# GITHUB_WEBHOOK_SECRET=your_webhook_secret
```

3. **Run in development mode:**

```bash
npm run dev
```

Open **`http://localhost:4000`**.

4. **Typecheck & production build:**

```bash
npm run lint
npm run build
npm start
```

---

## Deployment

**Live Demo:** [https://diffguard-liz0.onrender.com](https://diffguard-liz0.onrender.com)

Includes a [render.yaml](render.yaml) Blueprint configured for Render (`npm install --include=dev && npm run build` and `npm start` serving the Vite build via Express). Set `GEMINI_API_KEY` (and optionally `GITHUB_TOKEN` / `GITHUB_WEBHOOK_SECRET`) in your Render service environment variables.

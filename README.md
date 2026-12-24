# ALCHEMI — Automated Legacy Code Transformation Engine

**ALCHEMI** is a desktop and web-based automated legacy code transformation platform with human-in-the-loop review, designed to analyze and migrate legacy Java applications to memory-safe Rust services (`rust-axum`).

---

## Key Features

- **Core & Impact Auditing**: Static AST analysis and AI-assisted auditing to detect technology stacks, deprecated usages, dependency graphs, API surfaces, database/config impacts, and blast radius.
- **Readiness & Consensus**: Evaluates migration readiness scores and resolves consensus conflicts across audit stages.
- **Transformation Blueprinting**: Interactive human-in-the-loop review workflow (`BlueprintPage`) allowing developers to inspect, edit, reject, or bulk-approve migration steps.
- **Deterministic Java-to-Rust Transpiler**: Built-in multi-stage transpiler (`lexer`, `parser`, `semantic`, `codegen`) alongside NVIDIA NIM / AI-assisted code synthesis.
- **5-Level Verification Suite**: Validates generated Rust code across syntax/compilation, semantic equivalence, security, architecture, and completeness, with optional live `cargo check` / `cargo test` execution.
- **Dual Runtime Support**: Runs as a web application (Vite + React 19) or a native desktop application (Electron) with local folder import, Rust project export, and toolchain detection.
- **Rust Backend & PostgreSQL Persistence**: Axum-based Rust orchestration service (`backend/`) paired with PostgreSQL via Prisma ORM (`prisma/schema.prisma`) and SQLx.

---

## Tech Stack

### Frontend & Desktop
- **Framework**: React 19, TypeScript (~6.0), Vite 8
- **Styling**: Tailwind CSS 4 (`@tailwindcss/vite`), `clsx`, `tailwind-merge`
- **Routing & State**: `react-router-dom` 7 (`BrowserRouter` for web, `HashRouter` for Electron), Zustand 5, TanStack React Query 5
- **UI & Visualization**: `lucide-react`, `framer-motion`, `mermaid`, `sonner`
- **Validation & Archives**: `zod` 4, `jszip`
- **Desktop Runtime**: Electron 34, `electron-builder` 25
- **Testing & Linting**: Vitest 4, `@testing-library/react`, `jsdom`, `oxlint`

### Backend & Database
- **Backend Engine**: Rust (`ema-backend` in `backend/`), Axum 0.7, Tokio 1.38, Tower-HTTP 0.5, Reqwest 0.12, Serde
- **Database & ORM**: PostgreSQL, Prisma 7 (`@prisma/client`, `@prisma/adapter-pg`), SQLx 0.8 (Rust)

---

## Directory Structure

```text
project-alchemi/
├── backend/                    # Rust Axum orchestration service
│   ├── src/
│   │   ├── agents/             # CoreAnalysisAgent & ImpactAnalysisAgent
│   │   ├── db/                 # SQLx Postgres pool & repository
│   │   ├── models/             # Serde data contracts (CoreAudit, ImpactAudit)
│   │   └── main.rs             # Axum router, health check, & API endpoints
│   ├── Cargo.toml
│   └── .env.example
├── electron/                   # Electron desktop runtime
│   ├── main.cjs                # Main process, IPC handlers, Cargo runner, folder import/export
│   └── preload.cjs             # Exposes window.electronAPI & window.alchemiDesktop
├── prisma/                     # Database schema, migrations, and seed script
│   ├── migrations/
│   ├── schema.prisma           # Users, Organizations, Projects, Audits, Blueprints, Transformations
│   └── seed.mjs                # Seeds default admin and developer accounts
├── scripts/
│   └── ensure-migrations.mjs   # Idempotent migration runner/baseliner
├── src/
│   ├── api/                    # Frontend API clients (orchestrator, project, report, review, transform, nvidiaEngine)
│   ├── components/             # UI components (blueprint/, common/, layout/, etc.)
│   ├── config/env.ts           # Zod-validated environment configuration
│   ├── lib/
│   │   ├── transpiler/         # Deterministic Java-to-Rust transpiler (lexer, parser, semantic, codegen, ast)
│   │   ├── verification/       # 5-level verification validators (syntax, semantic, security, architecture, completeness)
│   │   └── ...                 # Analysis, desktop bridge, permissions, Prisma client, rollback, zipExtractor
│   ├── pages/                  # Route views (Dashboard, CoreAudit, ImpactAudit, Readiness, Blueprint, Report, Testing, Settings, etc.)
│   ├── server/                 # Server-side helpers (llm, rustGenerator, auditMapping, projectMapping)
│   ├── store/                  # Zustand stores (useAuthStore, useUiStore)
│   ├── tests/                  # Vitest unit & integration test suites
│   ├── types/                  # TypeScript contracts & Electron desktop bridge types
│   ├── utils/                  # Export utilities (exportPdfReport, exportRustCode)
│   ├── App.tsx                 # Root router & protected layout
│   └── main.tsx                # React entry point
├── .env.example                # Frontend/Prisma/AI environment variable template
├── .oxlintrc.json              # Oxlint configuration
├── package.json                # Scripts, dependencies, and electron-builder config
├── prisma.config.ts            # Prisma 7 configuration with @prisma/adapter-pg
└── vite.config.ts              # Vite config with local AI dev middleware & Cargo verification endpoints
```

---

## Architecture & Key Modules

### Frontend Routes (`src/App.tsx`)
- `/login` — Authentication (`LoginPage`)
- `/` — Project dashboard (`DashboardPage`)
- `/projects/:id/core-audit` — Core static/AST audit (`CoreAuditPage`)
- `/projects/:id/impact-audit` — Impact & blast-radius audit (`ImpactAuditPage`)
- `/projects/:id/readiness` — Readiness score & consensus (`ReadinessPage`)
- `/projects/:id/blueprint` — Human-in-the-loop migration blueprint (`BlueprintPage`)
- `/projects/:id/report` — Migration report & diff/rollback export (`ReportPage`)
- `/projects/:id/testing` — Rust verification & Cargo test runner (`TestingPage`)
- `/settings`, `/account`, `/integrations`, `/privacy-security` — Configuration & account views

### Rust Backend (`backend/src/main.rs`)
Exposes the following Axum endpoints (default port `8080`):
- `GET /api/v1/health` — Service & PostgreSQL connectivity check
- `GET /api/v1/projects`, `POST /api/v1/projects` — List and create projects
- `DELETE /api/v1/projects/:id` — Delete a project
- `POST /api/v1/ai/chat` — AI chat proxy
- `POST /api/v1/analyze/core` — Run `CoreAnalysisAgent` and persist `CoreAudit`
- `POST /api/v1/analyze/impact` — Run `ImpactAnalysisAgent` and persist `ImpactAudit`

### Electron Desktop Bridge (`electron/preload.cjs` & `electron/main.cjs`)
Exposes `window.alchemiDesktop` with IPC handlers for:
- `openJavaFolder` (`alchemi:open-java-folder`) — Native folder picker & Java/Gradle/Maven file collection
- `exportRustProject` (`alchemi:export-rust-project`) — Export generated Rust crate to disk
- `checkRustCode` (`alchemi:check-rust-code`) — Sandboxed `cargo check` / `cargo test` execution
- `getToolchainStatus` (`alchemi:get-toolchain-status`) — Detects local `cargo` and `rustc` versions
- `aiChat` (`alchemi:ai-chat`) — Desktop AI chat handler

---

## Setup & Configuration

### Prerequisites
- **Node.js**: v18+ / v20+
- **Rust**: Toolchain (`cargo`, `rustc`) for running `backend/` and live Cargo verification
- **PostgreSQL**: Local or hosted (e.g., Neon) database

### Environment Variables
Copy `.env.example` to `.env` in the project root:
```env
VITE_API_BASE_URL=/api/v1
VITE_USE_MOCKS=false
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require&channel_binding=require
POSTGRES_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require&channel_binding=require
NVIDIA_API_KEY=nvapi-xxxxxxxxxxxxxxxxxxxx
AIML_API_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

For the Rust backend, copy `backend/.env.example` to `backend/.env`:
```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require&channel_binding=require
POSTGRES_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require&channel_binding=require
PORT=8080
```

---

## Build, Run & Test

### Install & Database Setup
```bash
npm install
npm run db:seed       # Seeds default admin (admin/admin) and dev (baanbhaba/baanbhaba) users
```

### Development
```bash
# Start Vite dev server (port 5173)
npm run dev

# Start Rust backend (in backend/)
cd backend && cargo run

# Start Electron desktop app with Vite dev server
npm run electron:dev
```

### Testing & Linting
```bash
npm run test          # Run Vitest suite (vitest run)
npm run lint          # Run Oxlint
```

### Production Build
```bash
npm run build                 # prisma generate && tsc -b && vite build
npm run electron:build        # Build Electron desktop app
npm run electron:build:linux  # Build Linux AppImage / tar.gz
npm run electron:build:win    # Build Windows NSIS / portable
```

import type { MigrationReport, BlueprintStep, VerificationResult } from "../types/contracts";

export interface PdfCargoResult {
  available: boolean;
  cargoVersion?: string;
  mode?: "check" | "test";
  success?: boolean;
  durationMs?: number;
  diagnostics?: Array<{ level: string; code?: string; message: string; file?: string; line?: number }>;
  tests?: Array<{ name: string; status: "ok" | "failed" | "ignored" }>;
}

export interface PdfReportExtras {
  readinessScore?: number;
  verificationResults?: Record<string, VerificationResult>;
  cargoResult?: PdfCargoResult;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const AGENT_LABELS: Record<string, string> = {
  syntax_compilation: "Syntax & Static Pre-Check (Pre-Rustc)",
  semantic_equivalence: "Semantic Equivalence",
  architecture_framework: "Architecture & Framework",
  security: "Security Scan",
  migration_completeness: "Migration Completeness",
};

export function exportPdfReport(
  projectName: string,
  report: MigrationReport,
  steps: BlueprintStep[],
  reviewerRole: string = "Reviewer",
  extras: PdfReportExtras = {}
) {
  const totalUnits = report.entries.length;
  const approvedCount = steps.filter((s) => s.status === "approved").length;
  const rejectedCount = steps.filter((s) => s.status === "rejected").length;
  const pendingCount = Math.max(0, totalUnits - approvedCount - rejectedCount);

  const javaCodeCombined = report.entries.map((e) => e.java_code || "").join("\n");
  const rustCodeCombined = report.entries.map((e) => e.rust_code || "").join("\n");

  const javaLines = javaCodeCombined ? javaCodeCombined.split("\n").filter((l) => l.trim().length > 0).length : 0;
  const rustLines = rustCodeCombined ? rustCodeCombined.split("\n").filter((l) => l.trim().length > 0).length : 0;
  const unsafeBlocks = (rustCodeCombined.match(/\bunsafe\b/g) || []).length;
  const todoCount = (rustCodeCombined.match(/\b(?:todo|unimplemented)!\s*\(/g) || []).length;

  const totalTestsRun = report.entries.reduce((acc, e) => acc + (e.validation?.tests_run || 0), 0);
  const totalTestsPassed = report.entries.reduce((acc, e) => acc + (e.validation?.tests_passed || 0), 0);
  const readinessText =
    typeof extras.readinessScore === "number"
      ? `${extras.readinessScore}/100`
      : totalTestsRun > 0
      ? `${Math.round((totalTestsPassed / totalTestsRun) * 100)}%`
      : "Unverified";

  const detectedStackStr =
    report.core_audit?.detected_stack?.map((s) => `${s.technology} ${s.version}`).join(", ") || "Java Source";
  const hasAxum = /\baxum::|Router::new\b/.test(rustCodeCombined);
  const targetArchLabel = hasAxum ? "Rust (Axum 0.7 / Tokio)" : "Rust (Standard / Serde)";

  const cargo = extras.cargoResult;
  const cargoTests = cargo?.tests || [];
  const cargoPassed = cargoTests.filter((t) => t.status === "ok").length;
  const cargoSummaryText = !cargo
    ? "Not Run"
    : !cargo.available
    ? "Unavailable"
    : cargo.mode === "test"
    ? `${cargoPassed}/${cargoTests.length} passed`
    : cargo.success
    ? "Check Passed"
    : "Check Failed";

  const verificationEntries = extras.verificationResults ? Object.entries(extras.verificationResults) : [];
  const deprecatedUsages = report.core_audit?.deprecated_usages || [];
  const rollbackLines = (report.rollback_plan || "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const safeProjectName = escapeHtml(projectName);
  const safeReviewer = escapeHtml(reviewerRole);
  const generatedAt = new Date();
  const reportId = `ALC-${generatedAt.getTime().toString(36).toUpperCase()}`;

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>ALCHEMI Migration Report — ${safeProjectName}</title>
  <style>
    @page {
      size: A4;
      margin: 14mm 16mm;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; padding: 0; background: #ffffff; }
      .no-print { display: none !important; }
      .sheet { box-shadow: none; border: none; padding: 0; max-width: 100%; }
      .avoid-break { break-inside: avoid; page-break-inside: avoid; }
      tr { break-inside: avoid; page-break-inside: avoid; }
    }
    * { box-sizing: border-box; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background-color: #f1f5f9;
      margin: 0;
      padding: 28px 20px 48px;
      line-height: 1.5;
      font-size: 12.5px;
    }
    .toolbar {
      max-width: 920px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }
    .toolbar-note {
      font-size: 12px;
      color: #475569;
    }
    .btn-print {
      background: #0f172a;
      color: #ffffff;
      border: 1px solid #0f172a;
      padding: 9px 16px;
      font-size: 12px;
      font-weight: 600;
      border-radius: 8px;
      cursor: pointer;
    }
    .btn-print:hover { background: #1e293b; }
    .sheet {
      max-width: 920px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 36px 40px;
      box-shadow: 0 4px 24px rgba(15, 23, 42, 0.06);
    }
    .masthead {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 18px;
      margin-bottom: 22px;
    }
    .brand-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-mark {
      width: 28px;
      height: 28px;
      border-radius: 7px;
      background: #4f46e5;
      color: #ffffff;
      font-weight: 700;
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .brand-name {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: #0f172a;
    }
    .brand-sub {
      font-size: 11px;
      color: #64748b;
    }
    .doc-meta {
      text-align: right;
      font-size: 11px;
      color: #64748b;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .doc-pill {
      display: inline-block;
      background: #eef2ff;
      color: #4338ca;
      border: 1px solid #c7d2fe;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      margin-bottom: 4px;
    }
    .title-block {
      margin-bottom: 20px;
    }
    .title {
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      margin: 0 0 6px;
      color: #0f172a;
    }
    .meta-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 18px;
      font-size: 12px;
      color: #475569;
    }
    .meta-strip strong { color: #0f172a; font-weight: 600; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      margin-bottom: 22px;
    }
    .kpi-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 14px;
    }
    .kpi-label {
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
      font-weight: 600;
    }
    .kpi-val {
      font-size: 20px;
      font-weight: 700;
      color: #0f172a;
      margin-top: 3px;
      font-variant-numeric: tabular-nums;
    }
    .kpi-sub {
      font-size: 11px;
      color: #64748b;
      margin-top: 2px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .inventory-panel {
      background: #0f172a;
      color: #f8fafc;
      border-radius: 10px;
      padding: 16px 18px;
      margin-bottom: 24px;
    }
    .inventory-head {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #94a3b8;
      margin-bottom: 10px;
    }
    .inventory-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }
    .inv-label { font-size: 11px; color: #94a3b8; }
    .inv-val {
      font-size: 15px;
      font-weight: 700;
      color: #f8fafc;
      margin-top: 2px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .section-title {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #334155;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 6px;
      margin: 24px 0 12px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 20px;
      font-size: 11.5px;
    }
    th, td {
      border: 1px solid #e2e8f0;
      padding: 8px 10px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f8fafc;
      color: #475569;
      font-weight: 600;
      text-transform: uppercase;
      font-size: 10.5px;
      letter-spacing: 0.04em;
    }
    tbody tr:nth-child(even) { background: #f8fafc80; }
    .pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .pill-pass { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .pill-warn { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }
    .pill-fail { background: #fff1f2; color: #be123c; border: 1px solid #fecdd3; }
    .list-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 16px;
      margin-bottom: 18px;
    }
    .list-box ul, .list-box ol {
      margin: 0;
      padding-left: 18px;
      color: #334155;
      font-size: 12px;
      line-height: 1.7;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      background: #f1f5f9;
      padding: 1px 4px;
      border-radius: 4px;
      color: #0f172a;
    }
    .footer-sign {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 28px;
      margin-top: 32px;
      padding-top: 18px;
      border-top: 1px dashed #cbd5e1;
      font-size: 12px;
    }
    .sign-line {
      border-bottom: 1px solid #0f172a;
      height: 32px;
      margin-bottom: 6px;
    }
    .muted { color: #64748b; font-size: 11px; }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <span class="toolbar-note">ALCHEMI Print-Ready Executive Report (${reportId})</span>
    <button onclick="window.print()" class="btn-print">Print / Save as PDF</button>
  </div>

  <div class="sheet">
    <div class="masthead">
      <div class="brand-row">
        <div class="brand-mark">AL</div>
        <div>
          <div class="brand-name">ALCHEMI</div>
          <div class="brand-sub">Java-to-Rust Migration &amp; Verification Audit</div>
        </div>
      </div>
      <div class="doc-meta">
        <div class="doc-pill">Audit Certificate</div>
        <div>ID: ${reportId}</div>
        <div>${generatedAt.toISOString().replace("T", " ").slice(0, 19)} UTC</div>
      </div>
    </div>

    <div class="title-block">
      <h1 class="title">${safeProjectName}</h1>
      <div class="meta-strip">
        <span><strong>Source:</strong> ${escapeHtml(detectedStackStr)} (${javaLines} LOC)</span>
        <span><strong>Target:</strong> ${escapeHtml(targetArchLabel)} (${rustLines} LOC)</span>
        <span><strong>Reviewer:</strong> ${safeReviewer}</span>
      </div>
    </div>

    <div class="kpi-grid avoid-break">
      <div class="kpi-card">
        <div class="kpi-label">Modules</div>
        <div class="kpi-val">${totalUnits}</div>
        <div class="kpi-sub">${approvedCount} approved · ${pendingCount} pending</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Readiness Score</div>
        <div class="kpi-val">${readinessText}</div>
        <div class="kpi-sub">${rejectedCount} rejected</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Static Checks</div>
        <div class="kpi-val">${totalTestsPassed}/${totalTestsRun}</div>
        <div class="kpi-sub">${totalTestsRun > 0 ? `${Math.round((totalTestsPassed / totalTestsRun) * 100)}% passed` : "Not run"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Cargo Runner</div>
        <div class="kpi-val" style="font-size: 16px;">${escapeHtml(cargoSummaryText)}</div>
        <div class="kpi-sub">${cargo?.durationMs !== undefined ? `${cargo.durationMs}ms` : "Run in Testing tab"}</div>
      </div>
    </div>

    <div class="inventory-panel avoid-break">
      <div class="inventory-head">Measured Static Artifact Inventory</div>
      <div class="inventory-grid">
        <div>
          <div class="inv-label">Non-Empty LOC</div>
          <div class="inv-val">${javaLines} Java ➔ ${rustLines} Rust</div>
        </div>
        <div>
          <div class="inv-label">Safety &amp; Completeness</div>
          <div class="inv-val">${unsafeBlocks} unsafe · ${todoCount} todo!/unimplemented!</div>
        </div>
        <div>
          <div class="inv-label">Legacy Hazards Flagged</div>
          <div class="inv-val">${deprecatedUsages.length} item(s)</div>
        </div>
      </div>
    </div>

    ${
      verificationEntries.length > 0
        ? `<div class="avoid-break">
      <div class="section-title">5-Agent Verification Breakdown</div>
      <table>
        <thead>
          <tr>
            <th>Verification Agent</th>
            <th>Status</th>
            <th>Confidence</th>
            <th>Issues Flagged</th>
          </tr>
        </thead>
        <tbody>
          ${verificationEntries
            .map(([key, res]) => {
              const cls = res.status === "passed" ? "pill-pass" : res.status === "warning" ? "pill-warn" : "pill-fail";
              const conf = typeof res.confidence === "number" ? `${Math.round(res.confidence * 100)}%` : "N/A";
              const agentLabel =
                key === "syntax_compilation" && res.metrics?.rust_compiler_verified
                  ? "Syntax & Compilation (Rustc Verified)"
                  : AGENT_LABELS[key] || key;
              return `<tr>
                <td><strong>${escapeHtml(agentLabel)}</strong></td>
                <td><span class="pill ${cls}">${escapeHtml(res.status)}</span></td>
                <td>${conf}</td>
                <td>${res.issues?.length ?? 0}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`
        : ""
    }

    ${
      cargo && cargo.available
        ? `<div class="avoid-break">
      <div class="section-title">Live Rust Compiler &amp; Cargo Test Execution</div>
      <div class="list-box" style="margin-bottom: 12px;">
        <div style="font-size: 12px; color: #334155;">
          <strong>Toolchain:</strong> ${escapeHtml(cargo.cargoVersion || "cargo")} &nbsp;·&nbsp;
          <strong>Mode:</strong> <code>cargo ${escapeHtml(cargo.mode || "check")}</code> &nbsp;·&nbsp;
          <strong>Result:</strong> <span class="pill ${cargo.success ? "pill-pass" : "pill-fail"}">${cargo.success ? "PASSED" : "FAILED"}</span>
          ${cargo.durationMs !== undefined ? `&nbsp;·&nbsp; <strong>Duration:</strong> ${cargo.durationMs}ms` : ""}
        </div>
      </div>
      ${
        cargoTests.length > 0
          ? `<table>
        <thead>
          <tr>
            <th>Cargo Unit Test</th>
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          ${cargoTests
            .map((t) => {
              const cls = t.status === "ok" ? "pill-pass" : t.status === "ignored" ? "pill-warn" : "pill-fail";
              return `<tr>
                <td><code>${escapeHtml(t.name)}</code></td>
                <td><span class="pill ${cls}">${t.status === "ok" ? "PASS" : escapeHtml(t.status.toUpperCase())}</span></td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`
          : ""
      }
    </div>`
        : ""
    }

    <div class="section-title">Module Modernization &amp; Review Audit Trail</div>
    <table>
      <thead>
        <tr>
          <th>Module</th>
          <th>Target Pattern</th>
          <th>Risk</th>
          <th>Validation</th>
          <th>Decision</th>
        </tr>
      </thead>
      <tbody>
        ${report.entries
          .map((entry) => {
            const step = steps.find((s) => s.file_or_module === entry.unit);
            const risk = step?.risk_level ? step.risk_level.toUpperCase() : "UNKNOWN";
            const status = (step?.status || "pending").toLowerCase();
            const statusCls = status === "approved" ? "pill-pass" : status === "rejected" ? "pill-fail" : "pill-warn";
            const entryHasAxum = /\baxum::|Router::new\b/.test(entry.rust_code || "");
            const targetDesc = entryHasAxum ? "Rust Axum Handler Module" : "Rust Struct / Module";
            const valSummary = entry.validation
              ? `${entry.validation.tests_passed}/${entry.validation.tests_run} checks — ${entry.validation.coverage_note}`
              : "No validation run";
            return `<tr>
              <td><strong>${escapeHtml(entry.unit)}</strong></td>
              <td>${targetDesc}</td>
              <td>${escapeHtml(risk)}</td>
              <td>${escapeHtml(valSummary)}</td>
              <td><span class="pill ${statusCls}">${escapeHtml(status)}</span></td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>

    ${
      deprecatedUsages.length > 0
        ? `<div class="avoid-break">
      <div class="section-title">Detected Legacy Hazards (${deprecatedUsages.length})</div>
      <table>
        <thead>
          <tr>
            <th>Location</th>
            <th>API / Pattern</th>
            <th>Severity</th>
            <th>Recommendation</th>
          </tr>
        </thead>
        <tbody>
          ${deprecatedUsages
            .slice(0, 15)
            .map((u) => {
              const sev = u.severity || "medium";
              const sevCls = sev === "high" ? "pill-fail" : sev === "medium" ? "pill-warn" : "pill-pass";
              return `<tr>
                <td><code>${escapeHtml(u.file)}:${u.line}</code></td>
                <td><code>${escapeHtml(u.pattern)}</code></td>
                <td><span class="pill ${sevCls}">${escapeHtml(sev)}</span></td>
                <td>${escapeHtml(u.recommended_replacement)}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`
        : ""
    }

    <div class="avoid-break">
      <div class="section-title">Static Safety &amp; Scope Summary</div>
      <div class="list-box">
        <ul>
          <li><strong>Unsafe Block Scan:</strong> ${unsafeBlocks === 0 ? "Zero <code>unsafe</code> blocks detected in generated Rust output." : `${unsafeBlocks} <code>unsafe</code> block(s) flagged for manual review.`}</li>
          <li><strong>Incomplete Placeholders:</strong> ${todoCount === 0 ? "Zero <code>todo!()</code> / <code>unimplemented!()</code> placeholders detected." : `${todoCount} placeholder macro(s) remain unimplemented.`}</li>
          <li><strong>Verification Scope:</strong> Static metrics measure the generated Rust source; full runtime parity requires executing <code>cargo test</code> in the Testing tab or target CI environment.</li>
        </ul>
      </div>
    </div>

    ${
      rollbackLines.length > 0
        ? `<div class="avoid-break">
      <div class="section-title">Rollback &amp; Recovery Plan</div>
      <div class="list-box">
        <ul>
          ${rollbackLines.map((line: string) => `<li>${escapeHtml(line.replace(/^[-*]\s*/, ""))}</li>`).join("")}
        </ul>
      </div>
    </div>`
        : ""
    }

    <div class="footer-sign avoid-break">
      <div>
        <div class="sign-line"></div>
        <div><strong>Reviewer:</strong> ${safeReviewer}</div>
        <div class="muted">Exported from ALCHEMI workspace</div>
      </div>
      <div>
        <div class="sign-line"></div>
        <div><strong>Verification Summary:</strong> ${totalTestsPassed}/${totalTestsRun} static · Cargo: ${escapeHtml(cargoSummaryText)}</div>
        <div class="muted">Report ID: ${reportId}</div>
      </div>
    </div>
  </div>
</body>
</html>`;

  const win = window.open("", "_blank");
  if (win) {
    win.document.write(htmlContent);
    win.document.close();
  }
}

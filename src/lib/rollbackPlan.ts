export interface RollbackRunbookInput {
  projectId: string;
  projectName: string;
  entries: Array<{ unit: string; rust_code?: string }>;
  databaseImpacts?: Array<{ component?: string; risk?: string; notes?: string }>;
  configImpacts?: Array<{ file?: string; component?: string; risk?: string; notes?: string }>;
  cargoVerified?: boolean;
}

/**
 * Generates a project-specific Markdown Rollback Plan & Runbook shared across
 * both client report synthesis and serverless API report generation.
 */
export function buildRollbackRunbook(input: RollbackRunbookInput): string {
  const {
    projectId,
    projectName,
    entries,
    databaseImpacts = [],
    configImpacts = [],
    cargoVerified = false,
  } = input;

  const dbImpactNotes = databaseImpacts
    .map(
      (d) =>
        `- ${d.component || "State Layer"} [${(d.risk || "low").toUpperCase()}]: ${
          d.notes || "Verify state boundary"
        }`
    )
    .join("\n");

  const configImpactNotes = configImpacts
    .map(
      (c) =>
        `- ${c.file || c.component || "App Config"} [${(c.risk || "low").toUpperCase()}]: ${
          c.notes || "Restore legacy config"
        }`
    )
    .join("\n");

  const hasHttpSurface = entries.some((e) => /\baxum::|Router::new\b/.test(e.rust_code || ""));
  const unitListLines = entries
    .map((e) => `- Revert \`${e.unit}\` -> remove/unlink generated Rust module`)
    .join("\n");

  const cargoGateNote = cargoVerified
    ? "Live Cargo verification passed on isolated crate prior to cutover."
    : "Live Cargo verification has NOT passed on target crate yet — do not swap production traffic without `cargo test` green.";

  return `# Rollback Plan & Runbook — ${projectName} (${projectId})
## Pre-Flight Status
- Verification Gate: ${cargoGateNote}
- Affected Migrated Units (${entries.length}):
${unitListLines || "- (No individual module units recorded)"}

## Execution Steps
1. Source Control Revert:
   git checkout -- . && git revert --no-commit <migration-merge-sha>
2. ${
    hasHttpSurface
      ? "Restore HTTP Reverse Proxy / Ingress routing back to Java JVM service (:8080)"
      : "Restore Java library/CLI artifact classpath & binary entrypoint"
  }
3. State & Configuration Reversion:
${dbImpactNotes || "- In-memory state only — no schema DDL rollback required"}
${configImpactNotes || "- Standard environment configuration defaults"}
4. Post-Rollback Verification:
   ${hasHttpSurface ? "curl -fsS http://127.0.0.1:8080/health && tail -n 100 service.log" : "mvn test -q"}`;
}

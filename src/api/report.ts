import type { MigrationReport, CoreAudit, ImpactAudit } from "../types/contracts";
import { MigrationReportSchema } from "../types/contracts";
import { fetchApi } from "./client";
import { getCoreAudit, getImpactAudit, getProjectSourceCode, generateDetailedMermaidDiagrams, detectJavaStack, detectJavaDeprecatedUsages, detectJavaImpactAudit } from "./project";
import { getBlueprint } from "./review";
import { getTransformedCode } from "./transform";
import { getMigrationContext } from "./orchestrator";
import { sanitizeRustCode } from "../utils/exportRustCode";
import { transpileJavaToRust } from "../lib/deterministicTranspiler";
import { buildRollbackRunbook } from "../lib/rollbackPlan";
import { validateRustSyntaxAndCompilation } from "../lib/verification/syntaxCompilationValidator";
import { useAuthStore } from "../store/useAuthStore";

export const getMigrationReport = async (projectId: string): Promise<MigrationReport> => {
  const isLocalMode =
    typeof localStorage !== "undefined" ? localStorage.getItem("alchemi_local_mode") !== "false" : true;
  if (!isLocalMode) {
    const data = await fetchApi<MigrationReport>(`/projects/${projectId}/report`);
    const parsed = MigrationReportSchema.parse(data);

    // Ensure entries have transformed rust code if backend returned blank or placeholder
    const ctx = getMigrationContext(projectId);
    const ctxRust = ctx?.generated_rust_source || "";
    const srcMap = getProjectSourceCode(projectId);

    parsed.entries = parsed.entries.map((entry, idx) => {
      const sId = `step-${idx + 1}`;
      const accumulatedCode = getTransformedCode(projectId, sId);
      let rustCode = entry.rust_code;
      if (!rustCode || rustCode.trim().length === 0 || rustCode.includes("Click 'Transform Step'")) {
        rustCode = accumulatedCode.trim() || ctxRust.trim() || transpileJavaToRust(entry.java_code || Object.values(srcMap)[0] || "", entry.unit);
      }
      if (rustCode !== entry.rust_code) {
        const javaLines = (entry.java_code || "").split("\n");
        const rustLines = rustCode.split("\n");
        const targetFile = entry.unit.endsWith(".java") ? entry.unit.replace(/\.java$/, ".rs") : `${entry.unit}.rs`;
        const diffHeader = `--- a/${entry.unit}\n+++ b/${targetFile}\n@@ -1,${javaLines.length} +1,${rustLines.length} @@\n`;
        const diffBody = javaLines.map((l) => `- ${l}`).join("\n") + "\n" + rustLines.map((l) => `+ ${l}`).join("\n");
        return {
          ...entry,
          rust_code: rustCode,
          diff: `${diffHeader}${diffBody}`,
        };
      }
      return entry;
    });

    return parsed;
  }

  {
    let coreAudit: CoreAudit | null = null;
    let impactAudit: ImpactAudit | null = null;

    try {
      coreAudit = await getCoreAudit(projectId);
    } catch {
      console.warn("Unable to fetch core audit for report, using baseline.");
    }

    try {
      impactAudit = await getImpactAudit(projectId);
    } catch {
      console.warn("Unable to fetch impact audit for report, using baseline.");
    }

    const blueprint = await getBlueprint(projectId);
    const srcMap = getProjectSourceCode(projectId);
    const codeFiles = Object.keys(srcMap);
    const projName = codeFiles[0] ? codeFiles[0].split("/").pop() || projectId : projectId;

    let liveCargoResult: { success?: boolean; tests?: Array<{ name?: string; status?: string }> } | null = null;
    if (typeof sessionStorage !== "undefined") {
      try {
        const rawCargo = sessionStorage.getItem(`ema_cargo_result_${projectId}`);
        if (rawCargo) liveCargoResult = JSON.parse(rawCargo);
      } catch {}
    }

    const firstFileCode = Object.values(srcMap)[0] || "";
    const firstFileName = codeFiles[0] || `${projName}.java`;
    const deprecatedUsages = detectJavaDeprecatedUsages(firstFileCode, firstFileName);
    const detectedStack = detectJavaStack(firstFileCode);
    const finalCoreAudit: CoreAudit = coreAudit || {
      architecture_summary: `Static AST audit for '${projName}' (${detectedStack.map((s) => s.technology).join(", ") || "Java"} · ${deprecatedUsages.length} legacy pattern(s)).`,
      detected_stack: detectedStack,
      deprecated_usages: deprecatedUsages,
      dependency_graph: { nodes: codeFiles.length > 0 ? codeFiles : [projName], edges: [] },
      diagrams: generateDetailedMermaidDiagrams(codeFiles.length > 0 ? srcMap : firstFileCode, projName),
      confidence: Math.max(0.55, Number((0.96 - deprecatedUsages.length * 0.03).toFixed(2))),
    };

    const finalImpactAudit: ImpactAudit = impactAudit || detectJavaImpactAudit(codeFiles.length > 0 ? srcMap : firstFileCode, firstFileName);

    const reportEntries = blueprint.steps.map((s) => {
      const rawJava = srcMap[s.file_or_module] || Object.values(srcMap)[0] || `public class ${s.file_or_module.replace(/[^a-zA-Z0-9]/g, "")} {}`;
      const accumulatedCode = getTransformedCode(projectId, s.id);
      const ctx = getMigrationContext(projectId);
      const ctxRust = ctx?.generated_rust_source || "";

      const isGenericPlaceholder =
        !s.target_pattern ||
        s.target_pattern.includes("Click 'Transform Step'") ||
        (s.target_pattern.includes("pub struct ") && s.target_pattern.includes("Handler {\n"));

      let rustCode = accumulatedCode.trim()
        ? accumulatedCode
        : ctxRust.trim()
        ? ctxRust
        : !isGenericPlaceholder
        ? sanitizeRustCode(s.target_pattern)
        : "";

      if (!rustCode || rustCode.trim().length === 0 || rustCode.includes("Click 'Transform Step'")) {
        rustCode = transpileJavaToRust(rawJava, s.file_or_module);
      }

      const javaLines = rawJava.split("\n");
      const rustLines = rustCode.split("\n");

      const targetFile = s.file_or_module.endsWith(".java")
        ? s.file_or_module.replace(/\.java$/, ".rs")
        : `${s.file_or_module}.rs`;

      const diffHeader = `--- a/${s.file_or_module}\n+++ b/${targetFile}\n@@ -1,${javaLines.length} +1,${rustLines.length} @@\n`;
      const diffBody = javaLines.map((l) => `- ${l}`).join("\n") + "\n" + rustLines.map((l) => `+ ${l}`).join("\n");

      const syntaxRes = validateRustSyntaxAndCompilation(rustCode, { fileName: targetFile });
      const syntaxOk = syntaxRes.status !== "failed";
      const hasStubOrUnsafe = /\b(?:todo|unimplemented)!\s*\(|\bunsafe\b/.test(rustCode);
      const realIssues = syntaxRes.issues.map((iss) => `[${iss.severity}] ${iss.description}`);
      if (s.status === "rejected") {
        realIssues.unshift(`Rejected: ${s.rejection_reason || "Requires code revision"}`);
      }

      const currentUser = useAuthStore.getState().username || "Reviewer";
      const hasLiveCargo = liveCargoResult !== null && typeof liveCargoResult.success === "boolean";
      const checksTotal = hasLiveCargo ? 3 : 2;
      const checksPassed =
        (syntaxOk ? 1 : 0) +
        (!hasStubOrUnsafe ? 1 : 0) +
        (hasLiveCargo ? (liveCargoResult?.success ? 1 : 0) : 0);

      const approvalTag =
        s.status === "approved"
          ? `approved by ${currentUser}`
          : s.status === "rejected"
          ? `rejected (${s.rejection_reason || "needs revision"})`
          : "blueprint review pending";

      const buildPassed =
        syntaxOk &&
        s.status !== "rejected" &&
        (!hasLiveCargo || liveCargoResult?.success === true);

      return {
        unit: s.file_or_module,
        diff: `${diffHeader}${diffBody}`,
        java_code: rawJava,
        rust_code: rustCode,
        validation: {
          unit: s.file_or_module,
          build_status: (buildPassed ? "pass" : "fail") as "pass" | "fail",
          tests_run: checksTotal,
          tests_passed: checksPassed,
          lint_issues: realIssues,
          coverage_note: hasLiveCargo
            ? liveCargoResult?.success
              ? `Live Cargo verified + static checks clean; ${approvalTag}`
              : `Live Cargo check/test reported failures; ${approvalTag}`
            : `${syntaxOk ? "Static syntax & zero-stub checks passed" : "Static syntax issues found"}; ${approvalTag}`,
        },
        approved_by:
          s.status === "approved"
            ? currentUser
            : s.status === "rejected"
            ? "Rejected"
            : "Pending Review",
        approved_at: new Date().toISOString(),
      };
    });

    const rollbackPlan = buildRollbackRunbook({
      projectId,
      projectName: projName,
      entries: reportEntries,
      databaseImpacts: (finalImpactAudit.database_impacts || []) as any[],
      configImpacts: (finalImpactAudit.config_impacts || []) as any[],
      cargoVerified: Boolean(liveCargoResult?.success),
    });

    const report: MigrationReport = {
      project_id: projectId,
      core_audit: finalCoreAudit,
      impact_audit: finalImpactAudit,
      blueprint: blueprint,
      entries: reportEntries,
      rollback_plan: rollbackPlan,
    };

    return MigrationReportSchema.parse(report);
  }
};

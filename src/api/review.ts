import type { Blueprint, BlueprintStep } from "../types/contracts";
import { BlueprintSchema, BlueprintStepSchema } from "../types/contracts";
import { fetchApi } from "./client";
import { useAuthStore } from "../store/useAuthStore";
import { generateBlueprintWithNvidia } from "./nvidiaEngine";
import { getProjectSourceCode } from "./project";
import { detectJavaDeprecatedUsages } from "../lib/analysis";

let localBlueprintsStore: Record<string, Blueprint> = {};

const saveLocalBlueprint = (projectId: string, bp: Blueprint) => {
  localBlueprintsStore[projectId] = bp;
  try {
    sessionStorage.setItem(`ema_blueprint_${projectId}`, JSON.stringify(bp));
  } catch {}
};

export const getLocalBlueprint = (projectId: string): Blueprint | null => {
  if (localBlueprintsStore[projectId]) return localBlueprintsStore[projectId];
  try {
    const raw = sessionStorage.getItem(`ema_blueprint_${projectId}`) || localStorage.getItem(`ema_blueprint_${projectId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      localBlueprintsStore[projectId] = parsed;
      return parsed;
    }
  } catch {}
  return null;
};

export const getBlueprint = async (projectId: string): Promise<Blueprint> => {
  const cached = getLocalBlueprint(projectId);
  const srcMap = getProjectSourceCode(projectId);
  const codeFiles = Object.keys(srcMap);

  if (
    cached &&
    (!codeFiles.length || cached.steps.length >= codeFiles.length) &&
    cached.steps.some((s) => s.status !== "pending" || (s.target_pattern && s.target_pattern.length > 0))
  ) {
    return BlueprintSchema.parse(cached);
  }

  const isLocal =
    typeof localStorage !== "undefined" ? localStorage.getItem("alchemi_local_mode") !== "false" : true;
  if (!isLocal) {
    const data = await fetchApi<Blueprint>(`/projects/${projectId}/blueprint`);
    if (!data || !Array.isArray(data.steps)) {
      throw new Error(`Invalid blueprint payload received for project '${projectId}'.`);
    }
    saveLocalBlueprint(projectId, data);
    return BlueprintSchema.parse(data);
  }

  if (cached && (!codeFiles.length || cached.steps.length >= codeFiles.length)) {
    return BlueprintSchema.parse(cached);
  }

  const primaryFile = codeFiles[0] || `${projectId}.java`;

  // Derive real cross-file dependencies & risk from parsed Java classes/imports
  const classToStepId: Record<string, string> = {};
  codeFiles.forEach((filename, idx) => {
    const code = srcMap[filename] || "";
    const match = code.match(/(?:public\s+)?(?:class|interface|record|enum)\s+([A-Za-z0-9_]+)/);
    const clsName = match ? match[1] : filename.replace(/\.java$/, "").split("/").pop() || filename;
    classToStepId[clsName] = `step-${idx + 1}`;
  });

  const steps: BlueprintStep[] = codeFiles.length > 0
    ? codeFiles.map((filename, idx) => {
        const code = srcMap[filename] || "";
        const deprecated = detectJavaDeprecatedUsages(code, filename);
        const isWeb = /@(?:RestController|Controller|RequestMapping|GetMapping|PostMapping)\b|HttpServlet/.test(code);
        const methodCount = (code.match(/(?:public|protected|private)\s+(?:static\s+)?[\w<>[\]]+\s+[a-z][A-Za-z0-9_]*\s*\(/g) || []).length;
        const deps: string[] = [];
        for (const [cls, depStepId] of Object.entries(classToStepId)) {
          if (depStepId !== `step-${idx + 1}` && new RegExp(`\\b${cls}\\b`).test(code)) {
            deps.push(depStepId);
          }
        }
        const riskLevel: "low" | "medium" | "high" =
          deprecated.length >= 2 || /Thread\.stop|Unsafe|finalize\(/.test(code)
            ? "high"
            : isWeb || deprecated.length === 1 || methodCount > 4
            ? "medium"
            : "low";

        return {
          id: `step-${idx + 1}`,
          file_or_module: filename,
          what_changes: isWeb
            ? `Translate ${filename} (${methodCount} method(s)) into Axum router & Rust state structs`
            : `Transpile ${filename} (${methodCount} method(s)) to Rust structs and impl blocks`,
          why: deprecated.length > 0
            ? `Replaces ${deprecated.length} legacy Java pattern(s): ${deprecated.slice(0, 2).map((d) => d.pattern).join(", ")}`
            : `Port ${filename} types and business logic safely to Rust ownership semantics`,
          target_pattern: "",
          risk_level: riskLevel,
          depends_on: deps,
          status: "pending",
        };
      })
    : [
        {
          id: "step-1",
          file_or_module: primaryFile,
          what_changes: `Transpile ${primaryFile} to Rust module`,
          why: "No uploaded multi-file manifest found; single-unit AST migration",
          target_pattern: "",
          risk_level: "medium",
          depends_on: [],
          status: "pending",
        },
      ];

  const generated: Blueprint = {
    project_id: projectId,
    steps,
  };
  saveLocalBlueprint(projectId, generated);
  return BlueprintSchema.parse(generated);
};

export const regenerateBlueprintWithNvidiaAI = async (projectId: string): Promise<Blueprint> => {
  const { isDevMode } = useAuthStore.getState();
  const srcMap = getProjectSourceCode(projectId);
  const code = Object.values(srcMap).join("\n") || "public class Main { public static void main(String[] args) {} }";

  if (isDevMode) {
    const aiBlueprint = await generateBlueprintWithNvidia(projectId, projectId, code);
    if (aiBlueprint && aiBlueprint.steps && aiBlueprint.steps.length > 0) {
      localBlueprintsStore[projectId] = aiBlueprint;
      return BlueprintSchema.parse(aiBlueprint);
    }
  }
  return getBlueprint(projectId);
};

const isRemoteAiMode = () =>
  typeof localStorage !== "undefined" && localStorage.getItem("alchemi_local_mode") === "false";

export const approveBlueprintStep = async (
  projectId: string,
  stepId: string
): Promise<BlueprintStep> => {
  try {
    const data = await fetchApi<BlueprintStep>(
      `/projects/${projectId}/blueprint/steps/${stepId}/approve`,
      { method: "POST" }
    );
    if (localBlueprintsStore[projectId]) {
      const idx = localBlueprintsStore[projectId].steps.findIndex((s) => s.id === stepId);
      if (idx !== -1) localBlueprintsStore[projectId].steps[idx] = data;
    }
    return BlueprintStepSchema.parse(data);
  } catch (err) {
    if (isRemoteAiMode()) throw err;
    const blueprint = await getBlueprint(projectId);
    const step = blueprint.steps.find((s) => s.id === stepId);
    if (!step) throw new Error(`Step '${stepId}' not found`);
    step.status = "approved";
    step.rejection_reason = undefined;
    if (localBlueprintsStore[projectId]) {
      const idx = localBlueprintsStore[projectId].steps.findIndex((s) => s.id === stepId);
      if (idx !== -1) localBlueprintsStore[projectId].steps[idx] = step;
      saveLocalBlueprint(projectId, localBlueprintsStore[projectId]);
    }
    return BlueprintStepSchema.parse(step);
  }
};

export const rejectBlueprintStep = async (
  projectId: string,
  stepId: string,
  reason: string
): Promise<BlueprintStep> => {
  if (!reason || reason.trim().length === 0) {
    throw new Error("Rejection reason is required when rejecting a blueprint step.");
  }
  try {
    const data = await fetchApi<BlueprintStep>(
      `/projects/${projectId}/blueprint/steps/${stepId}/reject`,
      {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      }
    );
    if (localBlueprintsStore[projectId]) {
      const idx = localBlueprintsStore[projectId].steps.findIndex((s) => s.id === stepId);
      if (idx !== -1) localBlueprintsStore[projectId].steps[idx] = data;
    }
    return BlueprintStepSchema.parse(data);
  } catch (err) {
    if (isRemoteAiMode()) throw err;
    const blueprint = await getBlueprint(projectId);
    const step = blueprint.steps.find((s) => s.id === stepId);
    if (!step) throw new Error(`Step '${stepId}' not found`);
    step.status = "rejected";
    step.rejection_reason = reason.trim();
    if (localBlueprintsStore[projectId]) {
      const idx = localBlueprintsStore[projectId].steps.findIndex((s) => s.id === stepId);
      if (idx !== -1) localBlueprintsStore[projectId].steps[idx] = step;
      saveLocalBlueprint(projectId, localBlueprintsStore[projectId]);
    }
    return BlueprintStepSchema.parse(step);
  }
};

export const updateBlueprintStep = async (
  projectId: string,
  stepId: string,
  patch: Partial<BlueprintStep>
): Promise<BlueprintStep> => {
  try {
    const data = await fetchApi<BlueprintStep>(
      `/projects/${projectId}/blueprint/steps/${stepId}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      }
    );
    if (localBlueprintsStore[projectId]) {
      const idx = localBlueprintsStore[projectId].steps.findIndex((s) => s.id === stepId);
      if (idx !== -1) localBlueprintsStore[projectId].steps[idx] = data;
    }
    return BlueprintStepSchema.parse(data);
  } catch (err) {
    if (isRemoteAiMode()) throw err;
    const blueprint = await getBlueprint(projectId);
    const stepIndex = blueprint.steps.findIndex((s) => s.id === stepId);
    if (stepIndex === -1) throw new Error(`Step '${stepId}' not found`);
    blueprint.steps[stepIndex] = { ...blueprint.steps[stepIndex], ...patch };
    if (localBlueprintsStore[projectId]) {
      localBlueprintsStore[projectId].steps[stepIndex] = blueprint.steps[stepIndex];
      saveLocalBlueprint(projectId, localBlueprintsStore[projectId]);
    }
    return BlueprintStepSchema.parse(blueprint.steps[stepIndex]);
  }
};

export const approveAllBlueprintSteps = async (projectId: string): Promise<Blueprint> => {
  try {
    const data = await fetchApi<Blueprint>(`/projects/${projectId}/blueprint/approve-all`, {
      method: "POST",
    });
    localBlueprintsStore[projectId] = data;
    return BlueprintSchema.parse(data);
  } catch (err) {
    if (isRemoteAiMode()) throw err;
    const blueprint = await getBlueprint(projectId);
    blueprint.steps = blueprint.steps.map((s) => ({
      ...s,
      status: "approved",
      rejection_reason: undefined,
    }));
    saveLocalBlueprint(projectId, blueprint);
    return BlueprintSchema.parse(blueprint);
  }
};

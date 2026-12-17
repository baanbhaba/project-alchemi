import { summarizeJavaForAudit, transpileJavaProject } from "../lib/deterministicTranspiler";
import type {
  ProjectSummary,
  CoreAudit,
  ImpactAudit,
  ConsensusResult,
  ReadinessScore,
} from "../types/contracts";
import {
  ProjectSummarySchema,
  CoreAuditSchema,
  ImpactAuditSchema,
  ConsensusResultSchema,
  ReadinessScoreSchema,
} from "../types/contracts";
import { fetchApi } from "./client";
import { analyzeCoreWithNvidia, analyzeImpactWithNvidia } from "./nvidiaEngine";
import { useAuthStore } from "../store/useAuthStore";
import { getTransformedCode } from "./transform";
import {
  detectJavaStack,
  detectJavaDeprecatedUsages,
  detectJavaImpactAudit,
  calculateReadinessScore,
  calculateConsensus,
  normalizeCoreAudit,
  normalizeImpactAudit,
  generateDetailedMermaidDiagrams,
} from "../lib/analysis";

export {
  detectJavaStack,
  detectJavaDeprecatedUsages,
  detectJavaImpactAudit,
  calculateReadinessScore as calculateDynamicReadinessScore,
  calculateConsensus as calculateDynamicConsensus,
  generateDetailedMermaidDiagrams,
} from "../lib/analysis";

let localProjectsStore: Record<string, ProjectSummary> = {};
let lastPersistenceMode: "db" | "local" = "local";

export function getStoragePersistenceMode(): "db" | "local" {
  return lastPersistenceMode;
}
let sourceCodeStore: Record<string, string> = {};
let multiFileSourceStore: Record<string, Record<string, string>> = {};
let liveCoreAudits: Record<string, CoreAudit> = {};
let liveImpactAudits: Record<string, ImpactAudit> = {};

const safeStorage = {
  getItem: (key: string): string | null => {
    try {
      if (typeof window !== "undefined") {
        return window.localStorage?.getItem(key) || window.sessionStorage?.getItem(key) || null;
      }
    } catch {}
    return null;
  },
  setItem: (key: string, val: string): void => {
    try {
      if (typeof window !== "undefined") {
        window.localStorage?.setItem(key, val);
        window.sessionStorage?.setItem(key, val);
      }
    } catch {}
  },
};

const getPersistedSourceCode = (projectId: string): string => {
  if (sourceCodeStore[projectId]) return sourceCodeStore[projectId];
  try {
    const raw = safeStorage.getItem("ema_source_code_store");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed[projectId]) {
        sourceCodeStore[projectId] = parsed[projectId];
        return parsed[projectId];
      }
    }
  } catch {}
  return "";
};

const savePersistedSourceCode = (projectId: string, code: string) => {
  sourceCodeStore[projectId] = code;
  try {
    const raw = safeStorage.getItem("ema_source_code_store") || "{}";
    const parsed = JSON.parse(raw);
    parsed[projectId] = code;
    safeStorage.setItem("ema_source_code_store", JSON.stringify(parsed));
  } catch {}
};

export const getProjects = async (): Promise<ProjectSummary[]> => {
  try {
    const data = await fetchApi<ProjectSummary[]>("/projects");
    if (Array.isArray(data)) {
      const remoteIds = new Set(data.map((p) => p.id));
      for (const id of Object.keys(localProjectsStore)) {
        if (!remoteIds.has(id)) {
          delete localProjectsStore[id];
        }
      }
      data.forEach((p) => { localProjectsStore[p.id] = p; });
      lastPersistenceMode = "db";
      return data.map((item) => ProjectSummarySchema.parse(item));
    }
  } catch {
    lastPersistenceMode = "local";
    console.warn("[OFFLINE] Backend /projects unavailable — returning local store.");
  }
  return Object.values(localProjectsStore).map((p) => ProjectSummarySchema.parse(p));
};

export const getProjectDetails = async (projectId: string): Promise<any> => {
  try {
    const details = await fetchApi<any>(`/projects/${projectId}`);
    if (details && details.uploaded_sources && Array.isArray(details.uploaded_sources)) {
      const primary = details.uploaded_sources[0];
      const code = primary?.rawCode || primary?.raw_code;
      if (primary && code) {
        savePersistedSourceCode(projectId, code);
      }
    }
    if (details && details.impact_audit) {
      try {
        const norm = normalizeImpactAudit(details.impact_audit);
        if (norm) {
          liveImpactAudits[projectId] = ImpactAuditSchema.parse(norm);
        }
      } catch {}
    }
    if (details && details.core_audit) {
      try {
        const norm = normalizeCoreAudit(details.core_audit);
        if (norm) {
          liveCoreAudits[projectId] = CoreAuditSchema.parse(norm);
        }
      } catch {}
    }
    return details;
  } catch {
    console.warn(`[OFFLINE] Backend GET /projects/${projectId} unavailable.`);
    return {
      ...localProjectsStore[projectId],
      uploaded_sources: getProjectSourceCode(projectId),
      core_audit: liveCoreAudits[projectId] || null,
      impact_audit: liveImpactAudits[projectId] || null,
      blueprint: null,
    };
  }
};

export const createProject = async (data: {
  name: string;
  repo_url: string;
  javaCode?: string;
  files?: Record<string, string>;
}): Promise<ProjectSummary> => {
  const codeToSave = (data.javaCode && data.javaCode.trim().length > 0)
    ? data.javaCode
    : "";

  let initialReadiness = 0;
  let detectedJavaVersion = "Java";
  const hasRestTarget = /@(?:RestController|Controller|RequestMapping|GetMapping|PostMapping)\b|HttpServlet/.test(codeToSave);
  if (codeToSave) {
    const fileName = `${data.name.replace(/[^a-zA-Z0-9_]/g, "")}.java`;
    const detectedStack = detectJavaStack(codeToSave);
    if (detectedStack[0]?.version) {
      detectedJavaVersion = `Java ${detectedStack[0].version}`;
    }
    const detectedUsages = detectJavaDeprecatedUsages(codeToSave, fileName);
    const dynamicConfidence = Math.max(0.55, Number((0.95 - detectedUsages.length * 0.03).toFixed(2)));
    const coreAudit: CoreAudit = {
      architecture_summary: `Static AST audit for ${data.name} (${detectedStack.map((s) => s.technology).join(", ") || "Java"})`,
      detected_stack: detectedStack,
      deprecated_usages: detectedUsages,
      dependency_graph: { nodes: [data.name], edges: [] },
      diagrams: [],
      confidence: dynamicConfidence,
    };
    const impactAudit = detectJavaImpactAudit(codeToSave, fileName);
    const readiness = calculateReadinessScore(coreAudit, impactAudit, null);
    initialReadiness = readiness.overall;
  }

  const id = `proj-${Date.now().toString(36)}`;
  const newSummary: ProjectSummary = {
    id,
    name: data.name,
    repo_url: data.repo_url || "N/A",
    stage: codeToSave ? "analyzing" : "ingesting",
    readiness_score: initialReadiness,
    last_updated: new Date().toISOString(),
    java_from: detectedJavaVersion,
    java_to: hasRestTarget ? "Rust (Axum 0.7)" : "Rust",
  };
  localProjectsStore[id] = newSummary;

  if (codeToSave) {
    savePersistedSourceCode(id, codeToSave);
  }

  if (data.files) {
    const javaFiles: Record<string, string> = {};
    for (const [path, content] of Object.entries(data.files)) {
      if (path.endsWith(".java")) {
        javaFiles[path] = content;
      }
    }
    if (Object.keys(javaFiles).length > 0) {
      multiFileSourceStore[id] = javaFiles;
      try {
        const raw = safeStorage.getItem("ema_multi_source_store");
        const parsed = raw ? JSON.parse(raw) : {};
        parsed[id] = javaFiles;
        safeStorage.setItem("ema_multi_source_store", JSON.stringify(parsed));
      } catch {}
    }
  }

  try {
    const res = await fetchApi<ProjectSummary>("/projects", {
      method: "POST",
      body: JSON.stringify({ id, ...data }),
    });
    if (res && res.id) {
      localProjectsStore[res.id] = res;
      if (codeToSave) savePersistedSourceCode(res.id, codeToSave);
      return ProjectSummarySchema.parse(res);
    }
  } catch {
    console.warn("[OFFLINE] Backend /projects POST unavailable — creating in local store.");
  }
  return ProjectSummarySchema.parse(newSummary);
};

export const deleteProject = async (projectId: string): Promise<boolean> => {
  delete localProjectsStore[projectId];
  delete sourceCodeStore[projectId];
  delete liveCoreAudits[projectId];
  delete liveImpactAudits[projectId];

  try {
    const raw = safeStorage.getItem("ema_source_code_store");
    if (raw) {
      const parsed = JSON.parse(raw);
      delete parsed[projectId];
      safeStorage.setItem("ema_source_code_store", JSON.stringify(parsed));
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(`ema_blueprint_${projectId}`);
      sessionStorage.removeItem(`ema_transformed_${projectId}`);
      sessionStorage.removeItem(`ema_migration_artifact_${projectId}`);
      if (sessionStorage.getItem("ema_selected_project_id") === projectId) {
        sessionStorage.removeItem("ema_selected_project_id");
      }
    }
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(`ema_blueprint_${projectId}`);
      localStorage.removeItem(`ema_transformed_${projectId}`);
      localStorage.removeItem(`ema_migration_artifact_${projectId}`);
    }
  } catch {}

  try {
    await fetchApi<{ success: boolean }>(`/projects/${projectId}`, { method: "DELETE" });
    return true;
  } catch (err) {
    console.warn(`[OFFLINE] Backend DELETE /projects/${projectId} unavailable or failed:`, err);
    return true;
  }
};

export const uploadProjectSourceCode = async (projectId: string, code: string): Promise<boolean> => {
  savePersistedSourceCode(projectId, code);
  try {
    await fetchApi(`/projects/${projectId}/upload`, {
      method: "POST",
      body: JSON.stringify({ rawCode: code }),
    });
  } catch {
    console.warn(`[STORAGE] Upload to backend DB failed for ${projectId}, saved in local storage fallback.`);
  }
  return true;
};

export const getProjectSourceCode = (projectId: string): Record<string, string> => {
  if (multiFileSourceStore[projectId] && Object.keys(multiFileSourceStore[projectId]).length > 0) {
    return multiFileSourceStore[projectId];
  }
  try {
    const raw = safeStorage.getItem("ema_multi_source_store");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed[projectId] && Object.keys(parsed[projectId]).length > 0) {
        multiFileSourceStore[projectId] = parsed[projectId];
        return parsed[projectId];
      }
    }
  } catch {}
  const code = getPersistedSourceCode(projectId);
  if (code) return { "Main.java": code };
  return {};
};

// ── Core Audit ─────────────────────────────────────────────────────────────────
// Priority: 1) Cached / DB audit from getProjectDetails, 2) Live AI (NVIDIA) in devMode,
// 3) Backend POST /analyze/core, 4) Real AST code analysis (detectJavaStack / detectJavaDeprecatedUsages).

const isLocalDeterministicMode = (): boolean => {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem("alchemi_local_mode") !== "false";
    }
  } catch {}
  return true;
};

export const getCoreAudit = async (projectId: string): Promise<CoreAudit> => {
  const { isDevMode } = useAuthStore.getState();

  // Return in-memory cache
  if (liveCoreAudits[projectId]) return liveCoreAudits[projectId];

  const rawPersisted = getPersistedSourceCode(projectId);
  const srcMap = getProjectSourceCode(projectId);
  let javaCode =
    Object.keys(srcMap).length > 0
      ? summarizeJavaForAudit(srcMap, 12000)
      : typeof rawPersisted === "string"
      ? rawPersisted
      : "";

  const proj = localProjectsStore[projectId];
  const name = proj?.name || "Uploaded Project";

  // ── Local Deterministic Mode: Instant AST analysis, zero network wait ──────
  if (isLocalDeterministicMode() && javaCode.trim()) {
    const fileName = `${name.replace(/[^a-zA-Z0-9_]/g, "")}.java`;
    const deprecatedUsages = detectJavaDeprecatedUsages(javaCode, fileName);
    const detectedStack = detectJavaStack(javaCode);

    // Build real dependency graph from parsed classes & cross-file imports/references
    const classToFile: Record<string, string> = {};
    const nodeSet = new Set<string>();
    const edgeList: Array<{ from: string; to: string }> = [];
    const seenEdges = new Set<string>();

    const scanSources = Object.keys(srcMap).length > 0 ? srcMap : { [fileName]: javaCode };
    for (const [fPath, content] of Object.entries(scanSources)) {
      const clsMatches = [...content.matchAll(/(?:public\s+)?(?:class|interface|record|enum)\s+([A-Za-z0-9_]+)/g)];
      for (const cm of clsMatches) {
        classToFile[cm[1]] = fPath;
        nodeSet.add(cm[1]);
      }
    }
    const allClassNames = Object.keys(classToFile);
    for (const [fPath, content] of Object.entries(scanSources)) {
      const ownMatch = content.match(/(?:public\s+)?(?:class|interface|record|enum)\s+([A-Za-z0-9_]+)/);
      const fromCls = ownMatch ? ownMatch[1] : fPath;
      nodeSet.add(fromCls);
      for (const targetCls of allClassNames) {
        if (targetCls === fromCls) continue;
        if (new RegExp(`\\b${targetCls}\\b`).test(content)) {
          const edgeKey = `${fromCls}->${targetCls}`;
          if (!seenEdges.has(edgeKey)) {
            seenEdges.add(edgeKey);
            edgeList.push({ from: fromCls, to: targetCls });
          }
        }
      }
    }
    if (nodeSet.size === 0) nodeSet.add(name);

    const dynamicConfidence = Math.max(0.55, Number((0.96 - deprecatedUsages.length * 0.03).toFixed(2)));
    const astCore: CoreAudit = {
      architecture_summary: `Static AST audit for ${name}: ${nodeSet.size} class/module node(s), ${edgeList.length} dependency edge(s), stack: ${detectedStack.map((s) => `${s.technology} ${s.version}`).join(", ") || "Java"} (${deprecatedUsages.length} legacy pattern(s)).`,
      detected_stack: detectedStack,
      deprecated_usages: deprecatedUsages,
      dependency_graph: { nodes: Array.from(nodeSet), edges: edgeList },
      diagrams: generateDetailedMermaidDiagrams(scanSources, name, undefined, {
        nodes: Array.from(nodeSet),
        edges: edgeList,
      }),
      confidence: dynamicConfidence,
    };
    liveCoreAudits[projectId] = astCore;
    return astCore;
  }

  // Check if project details has it already
  try {
    const details = await getProjectDetails(projectId);
    if (details && details.core_audit) {
      const norm = normalizeCoreAudit(details.core_audit);
      if (norm) {
        const parsed = CoreAuditSchema.parse(norm);
        liveCoreAudits[projectId] = parsed;
        return parsed;
      }
    }
  } catch {}

  if (!javaCode.trim()) {
    try {
      const details = await getProjectDetails(projectId);
      const primary = details?.uploaded_sources?.[0];
      javaCode = primary?.rawCode || primary?.raw_code || "";
      if (javaCode) savePersistedSourceCode(projectId, javaCode);
    } catch {}
  }
  const transformedRust = getTransformedCode(projectId);
  const combinedContext = transformedRust
    ? `LEGACY JAVA SOURCE CODE:\n${javaCode}\n\nTRANSFORMED RUST MODULES FROM BLUEPRINT REVIEW:\n${transformedRust}`
    : javaCode;

  // ── Tier 1: Remote AI Mode — direct NVIDIA NIM call ────────────────────────
  if (isDevMode && javaCode.trim()) {
    const aiResult = await analyzeCoreWithNvidia(name, combinedContext);
    if (aiResult) {
      liveCoreAudits[projectId] = CoreAuditSchema.parse(aiResult);
      return liveCoreAudits[projectId];
    }
  }

  // ── Tier 2: Backend (throws on network error in Remote AI mode) ────────────
  const data = await fetchApi<CoreAudit>("/analyze/core", {
    method: "POST",
    body: JSON.stringify({ project_id: projectId, code: combinedContext }),
  });
  const parsed = CoreAuditSchema.parse(data);
  liveCoreAudits[projectId] = parsed;
  return parsed;
};

// ── Impact Audit ───────────────────────────────────────────────────────────────
// Priority: 1) Cached / DB audit from getProjectDetails, 2) Live AI (NVIDIA) in devMode,
// 3) Backend POST /analyze/impact, 4) Real AST code analysis (detectJavaImpactAudit).

export const getImpactAudit = async (projectId: string): Promise<ImpactAudit> => {
  const { isDevMode } = useAuthStore.getState();

  if (liveImpactAudits[projectId]) return liveImpactAudits[projectId];

  const rawPersisted = getPersistedSourceCode(projectId);
  const srcMap = getProjectSourceCode(projectId);
  let javaCode =
    Object.keys(srcMap).length > 0
      ? summarizeJavaForAudit(srcMap, 12000)
      : typeof rawPersisted === "string"
      ? rawPersisted
      : "";

  const proj = localProjectsStore[projectId];
  const name = proj?.name || "Uploaded Project";

  // ── Local Deterministic Mode: Instant AST impact analysis, zero network wait ──
  if (isLocalDeterministicMode() && javaCode.trim()) {
    const fileName = `${name.replace(/[^a-zA-Z0-9_]/g, "")}.java`;
    const computed = detectJavaImpactAudit(Object.keys(srcMap).length > 0 ? srcMap : javaCode, fileName);
    liveImpactAudits[projectId] = computed;
    return computed;
  }

  // Check if project details has it already
  try {
    const details = await getProjectDetails(projectId);
    if (details && details.impact_audit) {
      const norm = normalizeImpactAudit(details.impact_audit);
      if (norm) {
        const parsed = ImpactAuditSchema.parse(norm);
        liveImpactAudits[projectId] = parsed;
        return parsed;
      }
    }
  } catch {}

  if (!javaCode.trim()) {
    try {
      const details = await getProjectDetails(projectId);
      const primary = details?.uploaded_sources?.[0];
      javaCode = primary?.rawCode || primary?.raw_code || "";
      if (javaCode) savePersistedSourceCode(projectId, javaCode);
    } catch {}
  }
  const transformedRust = getTransformedCode(projectId);
  const combinedContext = transformedRust
    ? `LEGACY JAVA SOURCE CODE:\n${javaCode}\n\nTRANSFORMED RUST MODULES FROM BLUEPRINT REVIEW:\n${transformedRust}`
    : javaCode;

  // ── Tier 1: Remote AI Mode — direct NVIDIA NIM call ────────────────────────
  if (isDevMode && javaCode.trim()) {
    const aiResult = await analyzeImpactWithNvidia(name, combinedContext);
    if (aiResult) {
      liveImpactAudits[projectId] = ImpactAuditSchema.parse(aiResult);
      return liveImpactAudits[projectId];
    }
  }

  // ── Tier 2: Backend (throws on network error in Remote AI mode) ────────────
  const data = await fetchApi<ImpactAudit>("/analyze/impact", {
    method: "POST",
    body: JSON.stringify({ project_id: projectId, code: combinedContext }),
  });
  const parsed = ImpactAuditSchema.parse(data);
  liveImpactAudits[projectId] = parsed;
  return parsed;
};

// ── Consensus & Verification Evidence Helpers ───────────────────────────────
interface StoredConsensusState {
  resolvedTopics: string[];
  iteration: number;
}

const consensusStateMemory: Record<string, StoredConsensusState> = {};

function readConsensusState(projectId: string): StoredConsensusState {
  if (consensusStateMemory[projectId]) return consensusStateMemory[projectId];
  if (typeof sessionStorage !== "undefined") {
    try {
      const raw = sessionStorage.getItem(`ema_consensus_state_${projectId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.resolvedTopics)) {
          consensusStateMemory[projectId] = {
            resolvedTopics: parsed.resolvedTopics,
            iteration: Number(parsed.iteration) || 1,
          };
          return consensusStateMemory[projectId];
        }
      }
    } catch {}
  }
  return { resolvedTopics: [], iteration: 1 };
}

function writeConsensusState(projectId: string, state: StoredConsensusState) {
  consensusStateMemory[projectId] = state;
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.setItem(`ema_consensus_state_${projectId}`, JSON.stringify(state));
    } catch {}
  }
}

export function getStoredCargoResultSummary(projectId: string): {
  hasRun: boolean;
  success?: boolean;
  testsPassed: number;
  testsTotal: number;
} {
  if (typeof sessionStorage === "undefined") return { hasRun: false, testsPassed: 0, testsTotal: 0 };
  try {
    const raw = sessionStorage.getItem(`ema_cargo_result_${projectId}`);
    if (!raw) return { hasRun: false, testsPassed: 0, testsTotal: 0 };
    const parsed = JSON.parse(raw);
    const tests: Array<{ status?: string }> = Array.isArray(parsed.tests) ? parsed.tests : [];
    const passed = tests.filter((t) => t.status === "ok").length;
    return {
      hasRun: typeof parsed.success === "boolean",
      success: parsed.success,
      testsPassed: passed,
      testsTotal: tests.length,
    };
  } catch {
    return { hasRun: false, testsPassed: 0, testsTotal: 0 };
  }
}

export function toggleConsensusConflict(projectId: string, topic: string, resolved: boolean): StoredConsensusState {
  const prev = readConsensusState(projectId);
  const set = new Set(prev.resolvedTopics);
  if (resolved) set.add(topic);
  else set.delete(topic);
  const next: StoredConsensusState = {
    resolvedTopics: Array.from(set),
    iteration: prev.iteration,
  };
  writeConsensusState(projectId, next);
  return next;
}

export function advanceConsensusIteration(projectId: string): StoredConsensusState {
  const prev = readConsensusState(projectId);
  const next: StoredConsensusState = {
    resolvedTopics: prev.resolvedTopics,
    iteration: Math.min(5, (prev.iteration || 1) + 1),
  };
  writeConsensusState(projectId, next);
  return next;
}

function collectProjectEvidence(
  projectId: string,
  srcMap: Record<string, string>,
  blueprintSteps?: Array<{ status?: string }> | null
) {
  const cargo = getStoredCargoResultSummary(projectId);
  const cState = readConsensusState(projectId);
  const steps = blueprintSteps || [];
  const blueprintStepsTotal = steps.length;
  const approved = steps.filter((s) => s.status === "approved").length;
  const blueprintApprovedRatio = blueprintStepsTotal > 0 ? approved / blueprintStepsTotal : 0;

  let transpileErrors = 0;
  let transpileWarnings = 0;
  let moduleCount = Object.keys(srcMap).length;
  const hasJava = Object.keys(srcMap).some((k) => k.endsWith(".java") && srcMap[k].trim().length > 0);
  if (hasJava) {
    try {
      const tr = transpileJavaProject(srcMap);
      transpileErrors = tr.diagnostics.filter((d) => d.severity === "error").length;
      transpileWarnings = tr.diagnostics.filter((d) => d.severity === "warning").length;
      moduleCount = tr.modules.length;
    } catch {}
  }

  return {
    cargoSuccess: cargo.hasRun ? cargo.success : undefined,
    cargoTestsPassed: cargo.testsPassed,
    cargoTestsTotal: cargo.testsTotal,
    blueprintApprovedRatio,
    blueprintStepsTotal,
    transpileErrors,
    transpileWarnings,
    moduleCount,
    resolvedTopics: cState.resolvedTopics,
    iterationOverride: cState.iteration,
  };
}

// ── Consensus ──────────────────────────────────────────────────────────────────
// Always computed from real core + impact audit data. No predefined mock results.

export const getConsensusResult = async (projectId: string): Promise<ConsensusResult> => {
  if (!isLocalDeterministicMode()) {
    const data = await fetchApi<ConsensusResult>(`/projects/${projectId}/consensus`);
    return ConsensusResultSchema.parse(data);
  }

  const srcMap = getProjectSourceCode(projectId);
  const codeFiles = Object.keys(srcMap);
  const primaryFile = codeFiles[0] ? codeFiles[0].split("/").pop() || "App.java" : "Main.java";

  const coreAudit = await getCoreAudit(projectId).catch(() => null);
  const impactAudit = await getImpactAudit(projectId).catch(() => null);
  const blueprint = await import("./review")
    .then((m) => m.getBlueprint(projectId))
    .catch(() => null);
  const ev = collectProjectEvidence(projectId, srcMap, blueprint?.steps);

  const dynamicConsensus = calculateConsensus(coreAudit, impactAudit, primaryFile, ev);
  return ConsensusResultSchema.parse(dynamicConsensus);
};

// ── Readiness Score ────────────────────────────────────────────────────────────
// Always computed from real core + impact data. No predefined mock scores.

export const getReadinessScore = async (projectId: string): Promise<ReadinessScore> => {
  if (!isLocalDeterministicMode()) {
    const data = await fetchApi<ReadinessScore>(`/projects/${projectId}/readiness`);
    return ReadinessScoreSchema.parse(data);
  }

  const srcMap = getProjectSourceCode(projectId);
  const codeFiles = Object.keys(srcMap);
  const primaryFile = codeFiles[0] ? codeFiles[0].split("/").pop() || "App.java" : "Main.java";

  const coreAudit = await getCoreAudit(projectId).catch(() => null);
  const impactAudit = await getImpactAudit(projectId).catch(() => null);
  const blueprint = await import("./review")
    .then((m) => m.getBlueprint(projectId))
    .catch(() => null);
  const ev = collectProjectEvidence(projectId, srcMap, blueprint?.steps);
  const consensus = calculateConsensus(coreAudit, impactAudit, primaryFile, ev);
  const resolvedConflictsCount = consensus.conflicts.filter((c) => c.resolved).length;

  const dynamicReadiness = calculateReadinessScore(coreAudit, impactAudit, blueprint, {
    ...ev,
    resolvedConflictsCount,
    totalConflictsCount: consensus.conflicts.length,
  });

  if (localProjectsStore[projectId]) {
    localProjectsStore[projectId].readiness_score = dynamicReadiness.overall;
  }

  return ReadinessScoreSchema.parse(dynamicReadiness);
};

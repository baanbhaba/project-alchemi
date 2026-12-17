import { prisma } from "../lib/prisma.js";
import {
  calculateReadinessScore,
  detectJavaDeprecatedUsages,
  detectJavaImpactAudit,
  detectJavaStack,
  generateDetailedMermaidDiagrams,
} from "../lib/analysis.js";
import { summarizeJavaForAudit } from "../lib/deterministicTranspiler.js";

export function buildSourceMap(
  uploadedSources: Array<{ fileName?: string; rawCode?: string }>,
  fallbackCode?: string,
  projectName = "Project"
): {
  srcMap: Record<string, string>;
  combinedJava: string;
  primaryFile: string;
  primaryCode: string;
} {
  const srcMap: Record<string, string> = {};
  for (const s of uploadedSources || []) {
    if (s.fileName && typeof s.rawCode === "string" && s.rawCode.trim()) {
      srcMap[s.fileName] = s.rawCode;
    }
  }
  const files = Object.keys(srcMap);
  if (files.length === 0 && fallbackCode && fallbackCode.trim()) {
    const fallbackName = `${projectName.replace(/[^a-zA-Z0-9_]/g, "") || "Main"}.java`;
    srcMap[fallbackName] = fallbackCode;
  }
  const resolvedFiles = Object.keys(srcMap);
  const primaryFile = resolvedFiles[0] || `${projectName.replace(/[^a-zA-Z0-9_]/g, "") || "Main"}.java`;
  const primaryCode = srcMap[primaryFile] || fallbackCode || "";
  const combinedJava =
    resolvedFiles.length > 1
      ? summarizeJavaForAudit(srcMap, 24000)
      : primaryCode;
  return { srcMap, combinedJava, primaryFile, primaryCode };
}

export function buildStaticCoreAudit(projectName: string, srcMap: Record<string, string>) {
  const files = Object.keys(srcMap);
  const primaryFile = files[0] || `${projectName}.java`;
  const combinedJava = files.length > 1 ? summarizeJavaForAudit(srcMap, 24000) : srcMap[primaryFile] || "";
  const detectedStack = detectJavaStack(combinedJava);
  const deprecatedUsages = files.flatMap((file) => detectJavaDeprecatedUsages(srcMap[file], file));
  const diagrams = generateDetailedMermaidDiagrams(
    files.length > 0 ? srcMap : combinedJava,
    projectName
  );
  const dynamicConfidence = Math.max(
    0.55,
    Number((0.96 - Math.min(deprecatedUsages.length, 12) * 0.03).toFixed(2))
  );
  const scopeLabel = files.length > 1 ? `${files.length} Java modules` : primaryFile;

  return {
    architecture_summary: `Static AST audit of '${projectName}' (${scopeLabel}): detected ${
      detectedStack.map((s) => `${s.technology} ${s.version}`).join(", ") || "Java"
    } with ${deprecatedUsages.length} legacy API pattern(s) identified.`,
    detected_stack: detectedStack,
    deprecated_usages: deprecatedUsages,
    dependency_graph: {
      nodes: files.length > 0 ? files : [projectName],
      edges: [],
    },
    diagrams,
    confidence: dynamicConfidence,
  };
}

export function buildStaticImpactAudit(projectName: string, srcMap: Record<string, string>) {
  const files = Object.keys(srcMap);
  const primaryFile = files[0] || `${projectName}.java`;
  const combinedJava = files.length > 1 ? summarizeJavaForAudit(srcMap, 24000) : srcMap[primaryFile] || "";
  return detectJavaImpactAudit(combinedJava, primaryFile);
}

function toSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function toSnakeCaseKeys(value: any): any {
  if (Array.isArray(value)) return value.map(toSnakeCaseKeys);
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      out[toSnakeKey(k)] = toSnakeCaseKeys(v);
    }
    return out;
  }
  return value;
}

export function normalizeCoreAudit(raw: any) {
  if (!raw) return null;
  const audit = toSnakeCaseKeys(raw);
  return {
    architecture_summary: audit.architecture_summary || "Architecture audit",
    detected_stack: audit.detected_stack || [],
    deprecated_usages: audit.deprecated_usages || [],
    dependency_graph: audit.dependency_graph || { nodes: [], edges: [] },
    diagrams: audit.diagrams || [],
    confidence: typeof audit.confidence === "number" ? audit.confidence : 0,
  };
}

export function normalizeImpactAudit(raw: any) {
  if (!raw) return null;
  const audit = toSnakeCaseKeys(raw);
  return {
    api_surface: audit.api_surface || [],
    database_impacts: audit.database_impacts || [],
    config_impacts: audit.config_impacts || [],
    dependency_risks: audit.dependency_risks || [],
    blast_radius: audit.blast_radius || [],
    confidence: typeof audit.confidence === "number" ? audit.confidence : 0,
  };
}

export async function refreshProjectReadiness(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      coreAudit: true,
      impactAudit: true,
      blueprint: { include: { steps: true } },
    },
  });

  if (!project) return;

  const coreAudit = normalizeCoreAudit(project.coreAudit);
  const impactAudit = normalizeImpactAudit(project.impactAudit);
  const blueprint = project.blueprint
    ? {
        project_id: projectId,
        steps: project.blueprint.steps.map((s: any) => ({
          id: s.id,
          status: s.status,
        })),
      }
    : null;

  const readiness = calculateReadinessScore(coreAudit, impactAudit, blueprint);

  await prisma.project.update({
    where: { id: projectId },
    data: { stage: "readiness", readinessScore: readiness.overall },
  }).catch(() => null);

  return readiness;
}

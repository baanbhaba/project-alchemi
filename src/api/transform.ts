import { fetchApi } from "./client";
import { getProjectSourceCode } from "./project";
import { transpileJavaToRust } from "../lib/deterministicTranspiler";
import { useAuthStore } from "../store/useAuthStore";
import { updateBlueprintStep, getBlueprint } from "./review";
import { sanitizeRustCode } from "../utils/exportRustCode";
import { DEFAULT_AI_MODEL, resolveAiEndpoint } from "./nvidiaEngine";

export interface TransformationResponse {
  step_id: string;
  transformed_code: string;
  status: "completed" | "failed" | "in_progress";
}

let liveTransformations: Record<string, Record<string, string>> = {};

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

export const getTransformedCode = (projectId: string, stepId?: string): string => {
  try {
    const key = `ema_transformed_${projectId}`;
    const raw = safeStorage.getItem(key) || "{}";
    const existing = JSON.parse(raw);
    if (stepId) return existing[stepId] || liveTransformations[projectId]?.[stepId] || "";
    return Object.values(existing).join("\n\n") || Object.values(liveTransformations[projectId] || {}).join("\n\n");
  } catch {
    return Object.values(liveTransformations[projectId] || {}).join("\n\n");
  }
};

export const saveTransformedCode = (projectId: string, stepId: string, code: string) => {
  if (!liveTransformations[projectId]) liveTransformations[projectId] = {};
  liveTransformations[projectId][stepId] = code;
  try {
    const key = `ema_transformed_${projectId}`;
    const raw = safeStorage.getItem(key) || "{}";
    const existing = JSON.parse(raw);
    existing[stepId] = code;
    safeStorage.setItem(key, JSON.stringify(existing));
  } catch {}
};

import { isJavaSourceCode, generateRustCodeFromJava } from "../server/rustGenerator";
export { isJavaSourceCode, generateRustCodeFromJava };

export const triggerTransformation = async (
  projectId: string,
  stepId: string,
  fileOrCode?: string
): Promise<TransformationResponse> => {
  const sourceCodeMap = getProjectSourceCode(projectId);
  let javaCode = "";
  if (fileOrCode && sourceCodeMap[fileOrCode]) {
    javaCode = sourceCodeMap[fileOrCode];
  } else if (fileOrCode && fileOrCode.includes("class ")) {
    javaCode = fileOrCode;
  } else {
    // Find file matching stepId or step index
    const keys = Object.keys(sourceCodeMap);
    const stepIdx = parseInt(stepId.replace(/[^0-9]/g, ""), 10) - 1;
    if (!isNaN(stepIdx) && stepIdx >= 0 && keys[stepIdx]) {
      javaCode = sourceCodeMap[keys[stepIdx]];
    } else {
      javaCode = Object.values(sourceCodeMap)[0] || "";
    }
  }

  if (!isJavaSourceCode(javaCode)) {
    javaCode = Object.values(sourceCodeMap).join("\n") || "";
  }

  // Local deterministic mode (no external AI calls / zero credits)
  const useLocal =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("alchemi_local_mode") !== "false"
      : import.meta.env.VITE_USE_LOCAL_TRANSPILER !== "false";

  if (useLocal && javaCode.trim()) {
    const rustCode = transpileJavaToRust(javaCode, fileOrCode || stepId);
    saveTransformedCode(projectId, stepId, rustCode);
    return {
      step_id: stepId,
      status: "completed",
      transformed_code: rustCode,
    };
  }

  if (!isJavaSourceCode(javaCode)) {
    return {
      step_id: stepId,
      transformed_code: "// ERROR: Invalid input. Please provide valid Java source code for legacy migration.",
      status: "failed",
    };
  }

  const { devApiKey: devKey, devBaseUrl } = useAuthStore.getState();
  let configuredModel = DEFAULT_AI_MODEL;
  try {
    if (typeof localStorage !== "undefined") {
      configuredModel = localStorage.getItem("alchemi_ai_model") || DEFAULT_AI_MODEL;
    }
  } catch {}

  const isWebService = /@(?:RestController|Controller|RequestMapping|GetMapping|PostMapping|SpringBootApplication)\b|HttpServlet/.test(javaCode);

  const webMigrationGuidance = isWebService
    ? `\n5. SPRING BOOT & REST SERVICE MIGRATION (AXUM 0.7):
   - Translate Spring @RestController, @RequestMapping, @GetMapping, @PostMapping, @PutMapping, @DeleteMapping into Axum 0.7 routers (Router::new().route(...)), handler functions (axum::extract::Json, axum::extract::State), and axum::response::IntoResponse.
   - Translate dependency injection (@Autowired, service fields) into Axum application state: Arc<AppState> using axum::extract::State.`
    : `\n5. LIBRARY / DOMAIN SERVICE MIGRATION:
   - Translate classes cleanly into idiomatic Rust library modules and structs without injecting unused HTTP servers or Axum routers.`;

  const migrationPayload = {
    model: configuredModel,
    messages: [
      {
        role: "system",
        content: `You are the ALCHEMI CODE MIGRATION ENGINE. Convert the provided Java source code into modern, idiomatic, compilable Rust code.

CRITICAL ARCHITECTURAL CONSTRAINTS:
1. OUTPUT ONLY PURE, VALID, COMPILABLE RUST SOURCE CODE.
2. NO MARKDOWN FENCES (no \`\`\`rust or \`\`\`) and NO conversational prose.
3. PRESERVE FULL BUSINESS LOGIC AND METHOD BEHAVIOR:
   - Translate all classes, records, interfaces, fields, methods, algorithms, calculations, conditional statements, and loops.
   - NEVER replace method bodies with placeholder "println!" statements or dummy "todo!()". Implement the actual logic.
4. DOMAIN SERVICES, ENTITIES & COLLECTIONS:
   - Translate classes to idiomatic Rust structs with #[derive(Debug, Clone, Serialize, Deserialize)].
   - Implement methods on impl blocks with appropriate ownership (&self, &mut self, Self).
   - Convert legacy collections and APIs:
     * Vector<T> -> Vec<T>
     * Hashtable<K, V> -> std::collections::HashMap<K, V>
     * ArrayList<T> -> Vec<T>
     * Date / Calendar -> chrono::DateTime<chrono::Utc> or explicit timestamps
     * StringBuffer / StringBuilder -> String
   - Translate checked exceptions into Rust Result<T, E> using ? propagation.${webMigrationGuidance}`,
      },
      {
        role: "user",
        content: `Directly convert the following Java code into pure, idiomatic Rust code with zero markdown fences and zero explanatory notes. Output pure Rust code only:\n\n${javaCode}`,
      },
    ],
    temperature: 0.1,
    max_tokens: 4096,
  };

  if (typeof window !== "undefined" && devKey) {
    const endpoint = resolveAiEndpoint(devBaseUrl, true);
    const edgeRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${devKey}`,
      },
      body: JSON.stringify(migrationPayload),
    });

    if (!edgeRes.ok) {
      const errBody = await edgeRes.text().catch(() => edgeRes.statusText);
      throw new Error(`Configured AI endpoint returned HTTP ${edgeRes.status}: ${errBody}`);
    }
    const edgeData = await edgeRes.json();
    const rawCode = edgeData.choices?.[0]?.message?.content || edgeData.choices?.[0]?.message?.reasoning_content || "";
    if (!rawCode || !rawCode.trim()) {
      throw new Error("Configured AI endpoint returned an empty Rust code response.");
    }
    const cleanCode = sanitizeRustCode(rawCode);
    saveTransformedCode(projectId, stepId, cleanCode);
    updateBlueprintStep(projectId, stepId, { target_pattern: cleanCode }).catch(() => {});
    return { step_id: stepId, transformed_code: cleanCode, status: "completed" };
  }

  // Strategy 2: Server-side AI proxy (/api/v1/ai/chat)
  try {
    const origin = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
      ? window.location.origin
      : "http://localhost:5173";
    const chatUrl = typeof window !== "undefined" ? "/api/v1/ai/chat" : `${origin}/api/v1/ai/chat`;

    const res = await fetch(chatUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(migrationPayload),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(75000) : undefined,
    });

    if (res.ok) {
      const data = await res.json();
      const rawCode = data.choices?.[0]?.message?.content || "";
      if (!rawCode || rawCode.trim().length === 0) {
        throw new Error("AI Migration Engine returned empty code response. No output received from model.");
      }
      const cleanCode = sanitizeRustCode(rawCode);
      saveTransformedCode(projectId, stepId, cleanCode);
      updateBlueprintStep(projectId, stepId, { target_pattern: cleanCode }).catch(() => {});
      return { step_id: stepId, transformed_code: cleanCode, status: "completed" };
    } else {
      const errData = await res.json().catch(() => null);
      const errMsg = errData?.error || `AI proxy error (${res.status})`;
      throw new Error(`AI Code Migration failed: ${errMsg}`);
    }
  } catch (err: any) {
    console.error("[TRANSFORM] AI migration failed:", err?.message || err);
    throw err;
  }
};

export const getTransformationStatus = async (
  projectId: string
): Promise<{ stage: string; progress: number }> => {
  const isLocal =
    typeof localStorage !== "undefined" ? localStorage.getItem("alchemi_local_mode") !== "false" : true;
  if (isLocal) {
    const bp = await getBlueprint(projectId).catch(() => null);
    const total = bp?.steps?.length || 0;
    const completed = bp?.steps?.filter((s) => Boolean(getTransformedCode(projectId, s.id))).length || 0;
    if (total > 0) {
      return {
        stage: completed >= total ? "completed" : "transforming",
        progress: Math.round((completed / total) * 100),
      };
    }
    return {
      stage: getTransformedCode(projectId) ? "completed" : "pending",
      progress: getTransformedCode(projectId) ? 100 : 0,
    };
  }
  return await fetchApi<{ stage: string; progress: number }>(
    `/projects/${projectId}/transform/status`
  );
};

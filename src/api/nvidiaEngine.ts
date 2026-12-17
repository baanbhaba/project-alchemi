import type { CoreAudit, ImpactAudit, Blueprint } from "../types/contracts";
import { useAuthStore } from "../store/useAuthStore";

// All AI calls go through /api/v1/ai/chat or local dev proxy /nvidia-api/chat/completions
const AI_PROXY = "/api/v1/ai/chat";

const extractJsonBlock = (rawText: string): string => {
  const text = rawText.trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) return jsonMatch[0];
  return text;
};

export const DEFAULT_AI_MODEL = "meta/llama-3.1-70b-instruct";

export function resolveAiEndpoint(baseUrl: string, hasCustomKey: boolean): string {
  if (!hasCustomKey) return AI_PROXY;
  const cleanBase = (baseUrl || "").replace(/\/$/, "");
  if (!cleanBase || cleanBase.includes("integrate.api.nvidia.com")) {
    return "/nvidia-api/chat/completions";
  }
  if (cleanBase.includes("api.aimlapi.com")) {
    return "/aiml-api/chat/completions";
  }
  return cleanBase.endsWith("/chat/completions") ? cleanBase : `${cleanBase}/chat/completions`;
}

const getConfiguredAiSettings = () => {
  const { devApiKey, devBaseUrl } = useAuthStore.getState();
  let model = DEFAULT_AI_MODEL;
  try {
    if (typeof localStorage !== "undefined") {
      model = localStorage.getItem("alchemi_ai_model") || model;
    }
  } catch {}
  return {
    devKey: devApiKey,
    baseUrl: (devBaseUrl || "").replace(/\/$/, ""),
    model,
  };
};

async function callAiProxy(messages: { role: string; content: string }[], max_tokens = 4096): Promise<string> {
  const { devKey, baseUrl, model } = getConfiguredAiSettings();

  if (typeof window !== "undefined" && devKey) {
    const endpoint = resolveAiEndpoint(baseUrl, true);
    const edgeRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${devKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.1,
        max_tokens,
      }),
    });
    if (!edgeRes.ok) {
      const errBody = await edgeRes.text().catch(() => "");
      throw new Error(`AI API returned HTTP ${edgeRes.status}: ${errBody || edgeRes.statusText}`);
    }
    const edgeData = await edgeRes.json();
    const edgeContent = edgeData.choices?.[0]?.message?.content || edgeData.choices?.[0]?.message?.reasoning_content;
    if (!edgeContent || typeof edgeContent !== "string" || !edgeContent.trim()) {
      throw new Error("AI service returned empty response from configured API key.");
    }
    return edgeContent;
  }

  // Server-side AI proxy (/api/v1/ai/chat)
  const res = await fetch(AI_PROXY, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.1,
      max_tokens,
    }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    const errMsg = errData?.error || `AI API returned status ${res.status}`;
    throw new Error(`AI service failure: ${errMsg}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content || typeof content !== "string" || !content.trim()) {
    throw new Error("AI service returned empty response. No output from model.");
  }

  return content;
}

export const analyzeCoreWithNvidia = async (
  projectName: string,
  javaCode: string
): Promise<CoreAudit> => {
  if (!javaCode || !javaCode.trim()) {
    throw new Error("Cannot run Core Audit: no Java source code provided.");
  }
  const rawContent = await callAiProxy([
    {
      role: "system",
      content: `You are the EMA Core Analysis Agent. Your sole task is to analyze Java source code.
STRICT INPUT GUARDRAIL: Inspect the source code. If the input is NOT valid Java source code (e.g., conversational text, general questions, or non-Java code), return JSON with "architecture_summary": "ERROR: Invalid input. Only valid Java source code can be analyzed.", confidence: 0.0, detected_stack: [], deprecated_usages: [], dependency_graph: {"nodes": [], "edges": []}, diagrams: [].

If it IS valid Java source code, analyze it and return ONLY valid JSON matching this schema:
{
  "architecture_summary": "string",
  "detected_stack": [{"technology": "string", "version": "string", "status": "eol|deprecated|current"}],
  "deprecated_usages": [{"file": "string", "line": 1, "pattern": "string", "recommended_replacement": "string"}],
  "dependency_graph": {"nodes": ["string"], "edges": [{"from": "string", "to": "string"}]},
  "diagrams": [{"type": "string", "format": "mermaid", "content": "string"}],
  "confidence": 0.92
}`,
    },
    {
      role: "user",
      content: `Project Name: ${projectName}\nSource Code:\n${javaCode}`,
    },
  ]);

  return JSON.parse(extractJsonBlock(rawContent)) as CoreAudit;
};

export const analyzeImpactWithNvidia = async (
  projectName: string,
  javaCode: string
): Promise<ImpactAudit> => {
  if (!javaCode || !javaCode.trim()) {
    throw new Error("Cannot run Impact Audit: no Java source code provided.");
  }
  const rawContent = await callAiProxy([
    {
      role: "system",
      content: `You are the EMA Impact Analysis Agent. Your sole task is to analyze breaking changes for Java source code migration.
STRICT INPUT GUARDRAIL: Inspect the source code. If the input is NOT valid Java source code (e.g., conversational text, general questions, or non-Java code), return JSON with "confidence": 0.0, api_surface: [], database_impacts: [], config_impacts: [], dependency_risks: [], blast_radius: [].

If it IS valid Java source code, analyze it and return ONLY valid JSON matching this schema:
{
  "api_surface": [{"endpoint_or_interface": "string", "consumers": ["string"], "breaking_change_risk": "low|medium|high"}],
  "database_impacts": [{"component": "string", "risk": "low|medium|high", "notes": "string"}],
  "config_impacts": [{"file": "string", "risk": "low|medium|high", "notes": "string"}],
  "dependency_risks": [{"library": "string", "current_version": "string", "target_version": "string", "known_breaking_changes": ["string"]}],
  "blast_radius": [{"change": "string", "affected_files": ["string"], "severity": "low|medium|high"}],
  "confidence": 0.89
}`,
    },
    {
      role: "user",
      content: `Project Name: ${projectName}\nSource Code:\n${javaCode}`,
    },
  ]);

  return JSON.parse(extractJsonBlock(rawContent)) as ImpactAudit;
};

export const generateBlueprintWithNvidia = async (
  projectId: string,
  projectName: string,
  javaCode: string
): Promise<Blueprint> => {
  if (!javaCode || !javaCode.trim()) {
    throw new Error("Cannot generate AI Blueprint: no Java source code provided.");
  }
  const rawContent = await callAiProxy(
    [
      {
        role: "system",
        content: `You are the EMA Blueprint Agent. Your sole task is to generate migration blueprint steps for Java source code.
STRICT INPUT GUARDRAIL: Inspect the source code. If the input is NOT valid Java source code, return JSON with "project_id": "${projectId}" and "steps": [{"id": "step-1", "file_or_module": "InvalidInput", "what_changes": "Rejected", "why": "ERROR: Input is not valid Java source code", "target_pattern": "// ERROR: Please provide valid Java source code.", "risk_level": "high", "depends_on": [], "status": "rejected"}].

If it IS valid Java source code, generate a 3-step migration blueprint matching this schema:
{
  "project_id": "${projectId}",
  "steps": [
    {
      "id": "step-1",
      "file_or_module": "string (exact Java class name from code)",
      "what_changes": "string (specific code changes)",
      "why": "string (migration rationale)",
      "target_pattern": "string (actual rewritten Rust/Java 21 snippet for this class)",
      "risk_level": "medium",
      "depends_on": [],
      "status": "pending"
    }
  ]
}`,
      },
      {
        role: "user",
        content: `Project ID: ${projectId}\nProject Name: ${projectName}\nSource Code:\n${javaCode}`,
      },
    ],
    1000
  );

  const parsed = JSON.parse(extractJsonBlock(rawContent)) as Blueprint;
  parsed.project_id = projectId;

  if (parsed.steps) {
    parsed.steps = parsed.steps.map((s, idx) => ({
      id: s.id || `step-${idx + 1}`,
      file_or_module: s.file_or_module || "src/Main.java",
      what_changes: s.what_changes || "Migrate Java code",
      why: s.why || "Modernization",
      target_pattern: s.target_pattern || "// Transformed target code",
      risk_level: (["low", "medium", "high"] as const).includes(s.risk_level as any)
        ? (s.risk_level as "low" | "medium" | "high")
        : "medium",
      depends_on: Array.isArray(s.depends_on) ? s.depends_on : [],
      status: "pending" as const,
    }));
  }

  return parsed;
};

export interface AiProbeResult {
  ok: boolean;
  endpoint: string;
  model: string;
  httpStatus: number;
  latencyMs: number;
  authMode: "custom_key" | "server_proxy";
  replyText?: string;
  usage?: unknown;
  rawBody?: string;
  error?: string;
}

/**
 * Fires a live chat-completion request against either the supplied custom API key/URL
 * or the server-side AI proxy (/api/v1/ai/chat). Zero mocked fallbacks.
 */
export const testAiApiConnection = async (options?: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  prompt?: string;
}): Promise<AiProbeResult> => {
  const saved = getConfiguredAiSettings();
  const apiKey = (options?.apiKey ?? saved.devKey).trim();
  const baseUrl = (options?.baseUrl ?? saved.baseUrl).trim();
  const model = (options?.model ?? saved.model).trim() || DEFAULT_AI_MODEL;
  const prompt =
    (options?.prompt ?? "").trim() ||
    'Reply with a short confirmation string containing "PONG" and no code blocks.';

  const hasCustomKey = apiKey.length > 0;
  const endpoint = resolveAiEndpoint(baseUrl, hasCustomKey);
  const authMode: AiProbeResult["authMode"] = hasCustomKey ? "custom_key" : "server_proxy";
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (hasCustomKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.0,
        max_tokens: 48,
      }),
    });

    const latencyMs = Math.max(
      1,
      Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
    );
    const rawBody = await res.text().catch(() => "");
    let parsed: any = null;
    try {
      parsed = rawBody ? JSON.parse(rawBody) : null;
    } catch {}

    if (!res.ok) {
      const errMsg =
        parsed?.error?.message ||
        parsed?.error ||
        parsed?.detail ||
        rawBody ||
        res.statusText ||
        `HTTP ${res.status}`;
      return {
        ok: false,
        endpoint,
        model,
        httpStatus: res.status,
        latencyMs,
        authMode,
        rawBody,
        error: typeof errMsg === "string" ? errMsg : JSON.stringify(errMsg),
      };
    }

    const replyText =
      parsed?.choices?.[0]?.message?.content ||
      parsed?.choices?.[0]?.message?.reasoning_content ||
      "";
    if (!replyText || !String(replyText).trim()) {
      return {
        ok: false,
        endpoint,
        model,
        httpStatus: res.status,
        latencyMs,
        authMode,
        rawBody,
        error: "Upstream returned HTTP 200 but empty completion text (not valid OpenAI chat response).",
      };
    }

    return {
      ok: true,
      endpoint,
      model: parsed?.model || model,
      httpStatus: res.status,
      latencyMs,
      authMode,
      replyText: String(replyText).trim(),
      usage: parsed?.usage,
      rawBody,
    };
  } catch (err: any) {
    const latencyMs = Math.max(
      1,
      Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
    );
    return {
      ok: false,
      endpoint,
      model,
      httpStatus: 0,
      latencyMs,
      authMode,
      error: err instanceof Error ? err.message : String(err),
    };
  }
};

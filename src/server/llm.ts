export const DEFAULT_MODEL =
  process.env.NVIDIA_MODEL ||
  process.env.VITE_NVIDIA_MODEL ||
  "meta/llama-3.1-70b-instruct";

interface LlmCompletionOptions {
  temperature?: number;
  maxTokens?: number;
  model?: string;
  baseUrl?: string;
}

function resolveUpstreamEndpoint(customBaseUrl?: string, isAiml?: boolean): string {
  if (customBaseUrl && customBaseUrl.trim()) {
    try {
      const cleaned = customBaseUrl.trim().replace(/\/+$/, "");
      const parsed = new URL(cleaned);
      if (parsed.protocol === "https:") {
        return cleaned.endsWith("/chat/completions")
          ? cleaned
          : `${cleaned}/chat/completions`;
      }
    } catch {
      // Ignore malformed custom base URL and use provider default
    }
  }
  return isAiml
    ? "https://api.aimlapi.com/v1/chat/completions"
    : "https://integrate.api.nvidia.com/v1/chat/completions";
}

function resolveLlmConfig(opts?: LlmCompletionOptions) {
  const nvidiaKey = process.env.NVIDIA_API_KEY || process.env.VITE_NVIDIA_API_KEY;
  const aimlKey = process.env.AIML_API_KEY || process.env.VITE_AIML_API_KEY;
  const isAiml = !nvidiaKey && !!aimlKey;
  const apiKey = isAiml ? aimlKey : nvidiaKey;
  if (!apiKey) {
    throw new Error("Missing NVIDIA_API_KEY or AIML_API_KEY environment variable.");
  }

  const endpoint = resolveUpstreamEndpoint(opts?.baseUrl, isAiml);
  const model =
    opts?.model ||
    (isAiml ? "meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo" : DEFAULT_MODEL);

  return { apiKey, endpoint, model };
}

export async function completeJson<T>(
  systemPrompt: string,
  userContent: string,
  opts?: LlmCompletionOptions
): Promise<T | null> {
  const { apiKey, endpoint, model } = resolveLlmConfig(opts);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent },
        ],
        temperature: opts?.temperature ?? 0.2,
        max_tokens: opts?.maxTokens ?? 4096,
      }),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(75000) : undefined,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      console.error(`[LLM SERVER ERROR] Upstream API call failed (${response.status}): ${errText}`);
      throw new Error(`Upstream AI API error (${response.status}): ${errText}`);
    }

    const data: any = await response.json();
    const content: string | undefined = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.message?.reasoning_content;
    if (!content) {
      console.error("[LLM SERVER ERROR] Upstream API returned empty choices or message content.");
      throw new Error("Upstream AI API returned empty message content");
    }

    const cleaned = content
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    return JSON.parse(cleaned) as T;
  } catch (err) {
    console.error("LLM structured completion failed:", err);
    throw err;
  }
}

export async function completeText(
  systemPrompt: string,
  userContent: string,
  opts?: LlmCompletionOptions
): Promise<string> {
  const { apiKey, endpoint, model } = resolveLlmConfig(opts);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent },
        ],
        temperature: opts?.temperature ?? 0.1,
        max_tokens: opts?.maxTokens ?? 4096,
      }),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(75000) : undefined,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      console.error(`[LLM SERVER ERROR] Upstream API call failed (${response.status}): ${errText}`);
      throw new Error(`Upstream AI API error (${response.status}): ${errText}`);
    }

    const data: any = await response.json();
    const rawContent: string | undefined = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.message?.reasoning_content;
    if (!rawContent || !rawContent.trim()) {
      console.error("[LLM SERVER ERROR] Upstream API returned empty content.");
      throw new Error("Upstream AI API returned empty message content");
    }

    return rawContent
      .replace(/^```(?:rust)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  } catch (err) {
    console.error("LLM text completion failed:", err);
    throw err;
  }
}

export function buildMigrationSystemPrompt(isWebService: boolean): string {
  const basePrompt = `You are the ALCHEMI CODE MIGRATION ENGINE. Your sole purpose is to convert legacy Java source code (Java 8–21, Spring Boot, Java EE) into modern, idiomatic, 100% production-ready Rust code.

CRITICAL ARCHITECTURAL CONSTRAINTS:
1. OUTPUT ONLY PURE, VALID, COMPILABLE RUST SOURCE CODE.
2. ABSOLUTELY ZERO COMMENTS (no //, no /* */, no doc comments, no "// Note:", no disclaimer comments).
3. NO MARKDOWN FENCES (no \`\`\`rust or \`\`\`). Output pure Rust code only. No introductory, explanatory, or conversational text.
4. PRESERVE FULL BUSINESS LOGIC AND METHOD BEHAVIOR:
   - Translate all classes, records, interfaces, fields, methods, algorithms, calculations, conditional statements, and loops.
   - NEVER replace method bodies with placeholder "println!" statements or dummy "todo!()". Implement the actual logic.
   - NEVER generate interactive console stdin prompts (NO "print!(\\"Enter...\\")", NO "io::stdin().read_line()", NO terminal input prompts).
5. DOMAIN SERVICES, ENTITIES & COLLECTIONS:
   - Translate classes to idiomatic Rust structs with #[derive(Debug, Clone, serde::Serialize, serde::Deserialize)].
   - Implement methods on impl blocks with appropriate ownership (&self, &mut self, Self).
   - Convert legacy collections and APIs:
     * Vector<T> -> Vec<T>
     * Hashtable<K, V> -> std::collections::HashMap<K, V>
     * ArrayList<T> -> Vec<T>
     * Date / Calendar -> chrono::DateTime<chrono::Utc> or chrono::NaiveDateTime
     * StringBuffer / StringBuilder -> String
     * Thread.sleep() -> tokio::time::sleep() or std::thread::sleep()
   - Translate exceptions and error handling into Rust Result<T, E> using the ? operator.`;

  if (!isWebService) {
    return `${basePrompt}
6. PURE LIBRARY / DOMAIN MODULE:
   - This source unit is NOT an HTTP controller. Do NOT invent Axum routers, TcpListener servers, or synthetic async main() entrypoints unless present in the Java source.
   - Keep structs, fields, enums, and functions clean, modular, and directly reusable across crate modules.`;
  }

  return `${basePrompt}
6. SPRING BOOT & REST SERVICE MIGRATION (AXUM 0.7):
   - Translate Spring @RestController, @RequestMapping, @GetMapping, @PostMapping, @PutMapping, @DeleteMapping into Axum 0.7 routers (Router::new().route(...)), handler functions (axum::extract::Json, axum::extract::State), and axum::response::IntoResponse.
   - Translate dependency injection (@Autowired, service fields) into Axum application state: Arc<AppState> using axum::extract::State.
   - Preserve all JSON request/response contracts and data structures with serde::Serialize and serde::Deserialize.
7. SERVICE ENTRYPOINT:
   - When generating an executable microservice, provide an asynchronous Axum/Tokio main function:
     #[tokio::main]
     async fn main() -> Result<(), Box<dyn std::error::Error>> {
         let state = std::sync::Arc::new(AppState::new());
         let app = create_router(state);
         let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await?;
         axum::serve(listener, app).await?;
         Ok(())
     }`;
}

export const MIGRATION_SYSTEM_PROMPT = buildMigrationSystemPrompt(true);

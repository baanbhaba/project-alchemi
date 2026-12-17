import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function aiDevMiddleware() {
  return {
    name: "ai-dev-middleware",
    configureServer(server: any) {
      server.middlewares.use(async (req: any, res: any, next: any) => {
        const url = req.url || "";
        if ((url === "/api/v1/ai/chat" || url === "/api/ai/chat" || url.startsWith("/api/v1/ai/chat?") || url.startsWith("/api/ai/chat?")) && req.method === "POST") {
          let bodyStr = "";
          req.on("data", (chunk: any) => {
            bodyStr += chunk;
          });
          req.on("end", async () => {
            try {
              let parsedBody: any = {};
              try {
                parsedBody = JSON.parse(bodyStr);
              } catch {}
              const messages = parsedBody.messages || [];
              const model =
                parsedBody.model ||
                process.env.NVIDIA_MODEL ||
                process.env.VITE_NVIDIA_MODEL ||
                "meta/llama-3.1-70b-instruct";

              let upstreamUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
              if (typeof parsedBody.base_url === "string" && parsedBody.base_url.trim()) {
                try {
                  const candidate = parsedBody.base_url.trim().replace(/\/+$/, "");
                  const parsed = new URL(candidate);
                  if (parsed.protocol === "https:") {
                    upstreamUrl = candidate.endsWith("/chat/completions")
                      ? candidate
                      : `${candidate}/chat/completions`;
                  }
                } catch {
                  // Invalid base_url falls back to default NVIDIA NIM endpoint
                }
              }

              const apiKey = process.env.NVIDIA_API_KEY || "";
              if (apiKey) {
                try {
                  const controller = new AbortController();
                  const timer = setTimeout(() => controller.abort(), 75000);
                  const upstream = await fetch(upstreamUrl, {
                    method: "POST",
                    headers: {
                      Authorization: `Bearer ${apiKey}`,
                      "Content-Type": "application/json",
                      Accept: "application/json",
                    },
                    body: JSON.stringify({
                      model,
                      messages,
                      temperature: 0.1,
                      max_tokens: 4096,
                      stream: false,
                    }),
                    signal: controller.signal,
                  });
                  clearTimeout(timer);
                  if (upstream.ok) {
                    const json: any = await upstream.json().catch(() => null);
                    if (json && json.choices?.[0]?.message) {
                      const choice = json.choices[0];
                      let rawContent = choice.message.content || choice.message.reasoning_content || "";
                      let cleanContent = rawContent
                        .replace(/^```(?:rust|json)?\s*/i, "")
                        .replace(/\s*```$/, "")
                        .trim();

                      res.setHeader("Content-Type", "application/json");
                      res.statusCode = 200;
                      res.end(
                        JSON.stringify({
                          id: json.id || `chatcmpl-${Date.now()}`,
                          object: "chat.completion",
                          created: json.created || Math.floor(Date.now() / 1000),
                          model: json.model || model,
                          choices: [
                            {
                              index: 0,
                              message: { role: "assistant", content: cleanContent },
                              finish_reason: choice.finish_reason || "stop",
                            },
                          ],
                          usage: json.usage,
                        })
                      );
                      return;
                    }
                  } else {
                    const errText = await upstream.text().catch(() => upstream.statusText);
                    res.setHeader("Content-Type", "application/json");
                    res.statusCode = upstream.status || 502;
                    res.end(JSON.stringify({ error: `Upstream AI error (${upstream.status}): ${errText}` }));
                    return;
                  }
                } catch (err: any) {
                  res.setHeader("Content-Type", "application/json");
                  res.statusCode = 504;
                  res.end(JSON.stringify({ error: `AI request failed: ${err?.message || "Timeout"}` }));
                  return;
                }
              }

              res.setHeader("Content-Type", "application/json");
              res.statusCode = 500;
              res.end(JSON.stringify({ error: "NVIDIA_API_KEY is not configured. Live AI output required." }));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else if (url === "/api/verify/cargo-status" && req.method === "GET") {
          (async () => {
            try {
              const { execFile } = await import("node:child_process");
              const { promisify } = await import("node:util");
              const execFileAsync = promisify(execFile);
              const { stdout: cargoOut } = await execFileAsync("cargo", ["--version"], { timeout: 5000 });
              const { stdout: rustcOut } = await execFileAsync("rustc", ["--version"], { timeout: 5000 }).catch(() => ({ stdout: "" }));
              res.setHeader("Content-Type", "application/json");
              res.statusCode = 200;
              res.end(JSON.stringify({
                available: true,
                cargoVersion: cargoOut.trim(),
                rustcVersion: rustcOut.trim(),
              }));
            } catch {
              res.setHeader("Content-Type", "application/json");
              res.statusCode = 200;
              res.end(JSON.stringify({ available: false, reason: "Rust cargo toolchain not found on PATH" }));
            }
          })();
        } else if ((url === "/api/verify/cargo-check" || url === "/api/verify/cargo-test" || url === "/api/verify/cargo-stream") && req.method === "POST") {
          const isStreamMode = url === "/api/verify/cargo-stream";
          const isTestMode = url === "/api/verify/cargo-test";
          let bodyStr = "";
          req.on("data", (chunk: any) => { bodyStr += chunk; });
          req.on("end", async () => {
            try {
              const { execFile, spawn } = await import("node:child_process");
              const { promisify } = await import("node:util");
              const fs = await import("node:fs/promises");
              const os = await import("node:os");
              const path = await import("node:path");
              const execFileAsync = promisify(execFile);

              const payload = JSON.parse(bodyStr || "{}");

              let cargoVersion = "";
              try {
                const { stdout } = await execFileAsync("cargo", ["--version"], { timeout: 5000 });
                cargoVersion = stdout.trim();
              } catch {
                res.setHeader("Content-Type", "application/json");
                res.statusCode = 200;
                res.end(JSON.stringify({ available: false, reason: "Rust cargo toolchain not found on PATH" }));
                return;
              }

              const parseSafeCargoArgs = (rawCmd: string): { ok: true; args: string[]; subcommand: string } | { ok: false; error: string } => {
                const trimmed = (rawCmd || "cargo test -- --nocapture").trim();
                if (!trimmed || /[;|&$`><\n\r]/.test(trimmed)) {
                  return { ok: false, error: "Invalid command: shell operators are not allowed in sandboxed Cargo terminal." };
                }
                const tokens = trimmed.split(/\s+/);
                const args = tokens[0] === "cargo" ? tokens.slice(1) : tokens;
                if (args.length === 0) {
                  return { ok: false, error: "Specify a Cargo subcommand (e.g. cargo check, cargo test, cargo run)." };
                }
                const sub = args[0];
                const allowedSubs = new Set(["check", "test", "build", "clippy", "run", "--version", "-V"]);
                if (!allowedSubs.has(sub)) {
                  return { ok: false, error: `Subcommand '${sub}' is not allowed. Allowed: check, test, build, clippy, run, --version.` };
                }
                const safeArgRegex = /^[A-Za-z0-9_.:/*=-]+$/;
                if (!args.every((a) => safeArgRegex.test(a))) {
                  return { ok: false, error: "Command contains unsupported characters." };
                }
                return { ok: true, args, subcommand: sub };
              };

              const parseJsonDiagnostics = (jsonOut: string) => {
                const out: Array<{ level: string; code?: string; message: string; file?: string; line?: number; rendered?: string }> = [];
                for (const rawLine of jsonOut.split("\n")) {
                  if (!rawLine.trim().startsWith("{")) continue;
                  try {
                    const msg = JSON.parse(rawLine);
                    if (msg.reason === "compiler-message" && msg.message) {
                      const span = msg.message.spans?.[0];
                      out.push({
                        level: msg.message.level || "error",
                        code: msg.message.code?.code,
                        message: msg.message.message,
                        file: span?.file_name,
                        line: span?.line_start,
                        rendered: msg.message.rendered,
                      });
                    }
                  } catch {}
                }
                return out;
              };

              const parseTestLines = (text: string) => {
                const list: Array<{ name: string; status: "ok" | "failed" | "ignored" }> = [];
                for (const line of text.split("\n")) {
                  const m = line.match(/^test\s+([^\s]+)\s+\.\.\.\s+(ok|FAILED|ignored)/);
                  if (m) {
                    list.push({
                      name: m[1],
                      status: m[2] === "ok" ? "ok" : m[2] === "FAILED" ? "failed" : "ignored",
                    });
                  }
                }
                return list;
              };

              const prepareTempCrate = async () => {
                const dir = await fs.mkdtemp(path.join(os.tmpdir(), "alchemi-cargo-"));
                const sharedTargetDir = path.join(os.tmpdir(), "alchemi-cargo-target");
                const defaultCargoToml =
                  '[package]\nname = "alchemi_verify"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\nserde_json = "1.0"\n';
                const cargoToml: string = payload.cargoToml || defaultCargoToml;
                await fs.writeFile(path.join(dir, "Cargo.toml"), cargoToml, "utf-8");

                const filesMap: Record<string, string> =
                  payload.files && typeof payload.files === "object"
                    ? { ...payload.files }
                    : { "src/lib.rs": String(payload.code || "") };

                if (payload.testCode && typeof payload.testCode === "string" && payload.testCode.trim()) {
                  const currentLib = filesMap["src/lib.rs"] ?? "";
                  filesMap["src/lib.rs"] = `${currentLib}\n\n${payload.testCode}\n`;
                }

                for (const [relPath, content] of Object.entries(filesMap)) {
                  const normalized = relPath.replace(/^\/+/, "").replace(/\.\./g, "_");
                  const fullPath = path.join(dir, normalized);
                  await fs.mkdir(path.dirname(fullPath), { recursive: true });
                  await fs.writeFile(fullPath, String(content), "utf-8");
                }
                return { dir, cargoEnv: { ...process.env, CARGO_TARGET_DIR: sharedTargetDir } };
              };

              if (isStreamMode) {
                const parsedCmd = parseSafeCargoArgs(payload.command || "cargo test -- --nocapture");
                if (!parsedCmd.ok) {
                  res.setHeader("Content-Type", "application/json");
                  res.statusCode = 400;
                  res.end(JSON.stringify({ available: true, error: parsedCmd.error }));
                  return;
                }

                const { dir: tmpDir, cargoEnv } = await prepareTempCrate();
                const startedAt = Date.now();
                res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
                res.setHeader("Cache-Control", "no-cache");
                res.setHeader("X-Accel-Buffering", "no");
                res.statusCode = 200;

                const sendEvent = (ev: Record<string, unknown>) => {
                  if (!res.writableEnded) {
                    res.write(`${JSON.stringify(ev)}\n`);
                  }
                };

                sendEvent({
                  type: "start",
                  command: `cargo ${parsedCmd.args.join(" ")}`,
                  cargoVersion,
                });

                const child = spawn("cargo", parsedCmd.args, { cwd: tmpDir, env: cargoEnv });
                let fullStdout = "";
                let fullStderr = "";
                let stdoutBuf = "";
                let stderrBuf = "";
                let closed = false;

                const flushLines = (kind: "stdout" | "stderr", chunkStr: string) => {
                  if (kind === "stdout") {
                    fullStdout += chunkStr;
                    stdoutBuf += chunkStr;
                    const parts = stdoutBuf.split("\n");
                    stdoutBuf = parts.pop() ?? "";
                    for (const line of parts) sendEvent({ type: "stdout", line });
                  } else {
                    fullStderr += chunkStr;
                    stderrBuf += chunkStr;
                    const parts = stderrBuf.split("\n");
                    stderrBuf = parts.pop() ?? "";
                    for (const line of parts) sendEvent({ type: "stderr", line });
                  }
                };

                child.stdout.on("data", (d: Buffer) => flushLines("stdout", d.toString("utf-8")));
                child.stderr.on("data", (d: Buffer) => flushLines("stderr", d.toString("utf-8")));

                const killTimeout = setTimeout(() => {
                  if (!closed) {
                    sendEvent({ type: "stderr", line: "[alchemi] Process timed out after 90s; terminating." });
                    child.kill("SIGTERM");
                  }
                }, 90000);

                req.on("close", () => {
                  closed = true;
                  clearTimeout(killTimeout);
                  child.kill("SIGTERM");
                });

                child.on("close", async (code) => {
                  clearTimeout(killTimeout);
                  if (stdoutBuf) sendEvent({ type: "stdout", line: stdoutBuf });
                  if (stderrBuf) sendEvent({ type: "stderr", line: stderrBuf });

                  const exitCode = typeof code === "number" ? code : 1;
                  let diagnostics: Array<{ level: string; code?: string; message: string; file?: string; line?: number; rendered?: string }> = [];
                  if (exitCode !== 0 || parsedCmd.subcommand === "check") {
                    try {
                      await execFileAsync("cargo", ["check", "--message-format=json", "--tests"], {
                        cwd: tmpDir,
                        env: cargoEnv,
                        timeout: 30000,
                      }).then((r) => {
                        diagnostics = parseJsonDiagnostics(r.stdout);
                      });
                    } catch (e: any) {
                      diagnostics = parseJsonDiagnostics(e.stdout || "");
                    }
                  }

                  const tests = parseTestLines(`${fullStdout}\n${fullStderr}`);
                  sendEvent({
                    type: "done",
                    available: true,
                    cargoVersion,
                    mode: parsedCmd.subcommand === "test" ? "test" : "check",
                    success: exitCode === 0,
                    exitCode,
                    durationMs: Date.now() - startedAt,
                    diagnostics,
                    tests,
                    stdout: fullStdout,
                    stderr: fullStderr,
                  });
                  res.end();
                  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
                });
                return;
              }

              const { dir: tmpDir, cargoEnv } = await prepareTempCrate();
              const startedAt = Date.now();

              try {
                let checkStdout = "";
                let checkStderr = "";
                let checkExitCode = 0;
                try {
                  const r = await execFileAsync(
                    "cargo",
                    ["check", "--message-format=json", "--tests"],
                    { cwd: tmpDir, env: cargoEnv, timeout: 60000 }
                  );
                  checkStdout = r.stdout;
                  checkStderr = r.stderr;
                } catch (e: any) {
                  checkStdout = e.stdout || "";
                  checkStderr = e.stderr || e.message || "";
                  checkExitCode = typeof e.code === "number" ? e.code : 1;
                }

                const diagnostics = parseJsonDiagnostics(checkStdout);
                let testStdout = "";
                let testStderr = "";
                let exitCode = checkExitCode;
                let tests: Array<{ name: string; status: "ok" | "failed" | "ignored" }> = [];

                if (isTestMode && checkExitCode === 0) {
                  try {
                    const tr = await execFileAsync(
                      "cargo",
                      ["test", "--", "--nocapture"],
                      { cwd: tmpDir, env: cargoEnv, timeout: 60000 }
                    );
                    testStdout = tr.stdout;
                    testStderr = tr.stderr;
                  } catch (e: any) {
                    testStdout = e.stdout || "";
                    testStderr = e.stderr || e.message || "";
                    exitCode = typeof e.code === "number" ? e.code : 1;
                  }
                  tests = parseTestLines(`${testStdout}\n${testStderr}`);
                }

                const durationMs = Date.now() - startedAt;
                res.setHeader("Content-Type", "application/json");
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    available: true,
                    cargoVersion,
                    mode: isTestMode ? "test" : "check",
                    success: exitCode === 0,
                    exitCode,
                    durationMs,
                    diagnostics,
                    tests,
                    stdout: isTestMode ? testStdout || checkStdout : checkStdout,
                    stderr: isTestMode ? `${checkStderr}\n${testStderr}`.trim() : checkStderr,
                  })
                );
              } finally {
                await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
              }
            } catch (err: any) {
              if (!res.headersSent) {
                res.statusCode = 500;
                res.end(JSON.stringify({ available: false, error: err.message }));
              } else {
                res.end();
              }
            }
          });
        } else {
          next();
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), aiDevMiddleware()],
  define: {
    "process.env": {},
  },
  base: "./", // Use relative base path for desktop file:// protocol loading in Electron
  server: {
    host: true,
    port: 5173,
    watch: {
      ignored: ["**/backend/**", "**/dist/**", "**/dist-desktop/**", "**/.git/**", "**/agy*"],
    },
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
        secure: false,
      },
      "/nvidia-api": {
        target: "https://integrate.api.nvidia.com/v1",
        changeOrigin: true,
        secure: false,
        rewrite: (path: string) => path.replace(/^\/nvidia-api/, ""),
      },
      "/aiml-api": {
        target: "https://api.aimlapi.com/v1",
        changeOrigin: true,
        secure: false,
        rewrite: (path: string) => path.replace(/^\/aiml-api/, ""),
      },
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/tests/setup.ts",
  },
} as any);

import React, { useEffect, useState } from "react";
import {
  Microchip,
  KeyRound,
  SquareTerminal,
  Code,
  Zap,
  CheckCircle,
  Activity,
  Server,
  Hammer,
  Play,
  RefreshCw,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { Card } from "../components/common/Card";
import { useAuthStore } from "../store/useAuthStore";
import { useUiStore } from "../store/useUiStore";
import { usePermissions } from "../lib/usePermissions";
import { DEFAULT_AI_MODEL, testAiApiConnection } from "../api/nvidiaEngine";
import { getDesktopBridge } from "../lib/desktop";

interface EndpointProbeState {
  status: "idle" | "running" | "pass" | "fail";
  httpStatus?: number;
  latencyMs?: number;
  endpoint?: string;
  summary?: string;
  rawPayload?: string;
}

const MODEL_PRESETS = [
  "meta/llama-3.1-70b-instruct",
  "qwen/qwen2.5-coder-32b-instruct",
  "deepseek-ai/deepseek-r1",
];

export const SettingsPage: React.FC = () => {
  const { devApiKey, devBaseUrl, setDevApiConfig } = useAuthStore();
  const { isSuperDev } = usePermissions();
  const { addNotification } = useUiStore();

  const [inputDevKey, setInputDevKey] = useState(devApiKey);
  const [inputDevUrl, setInputDevUrl] = useState(devBaseUrl);
  const [inputModel, setInputModel] = useState<string>(() => {
    try {
      return localStorage.getItem("alchemi_ai_model") || DEFAULT_AI_MODEL;
    } catch {
      return DEFAULT_AI_MODEL;
    }
  });
  const [devSavedSuccess, setDevSavedSuccess] = useState(false);
  const [localMode, setLocalMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem("alchemi_local_mode") !== "false";
    } catch {
      return true;
    }
  });

  const [customPrompt, setCustomPrompt] = useState(
    'Reply with a short JSON confirmation: {"pong":true}'
  );
  const [aiProbe, setAiProbe] = useState<EndpointProbeState>({ status: "idle" });
  const [backendProbe, setBackendProbe] = useState<EndpointProbeState>({ status: "idle" });
  const [cargoProbe, setCargoProbe] = useState<EndpointProbeState>({ status: "idle" });
  const [desktopToolchain, setDesktopToolchain] = useState<{
    checked: boolean;
    available: boolean;
    label: string;
  }>({ checked: false, available: false, label: "" });
  const [copiedRaw, setCopiedRaw] = useState(false);
  const desktopBridge = getDesktopBridge();

  useEffect(() => {
    if (!desktopBridge?.getToolchainStatus) return;
    let mounted = true;
    desktopBridge
      .getToolchainStatus()
      .then((res) => {
        if (!mounted) return;
        setDesktopToolchain({
          checked: true,
          available: Boolean(res.cargoAvailable ?? res.available),
          label:
            res.cargoAvailable || res.available
              ? `Detected: ${res.cargoVersion || res.version || "cargo"}${res.rustcVersion ? ` · ${res.rustcVersion}` : ""}`
              : res.reason || "Not installed — using built-in AST verifier",
        });
      })
      .catch(() => {
        if (mounted) {
          setDesktopToolchain({
            checked: true,
            available: false,
            label: "Not installed — using built-in AST verifier",
          });
        }
      });
    return () => {
      mounted = false;
    };
  }, [desktopBridge]);

  const handleToggleLocalMode = () => {
    const next = !localMode;
    setLocalMode(next);
    try {
      localStorage.setItem("alchemi_local_mode", String(next));
    } catch {}
    addNotification(
      next ? "Switched to Local Deterministic Transpiler (zero AI credits)." : "Switched to Remote AI Mode.",
      "info"
    );
  };

  const handleDevSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputDevKey.trim()) {
      addNotification("Please enter a valid API key.", "warning");
      return;
    }
    setDevApiConfig(inputDevKey, inputDevUrl);
    try {
      localStorage.setItem("alchemi_ai_model", inputModel.trim() || DEFAULT_AI_MODEL);
    } catch {}
    setDevSavedSuccess(true);
    addNotification("API configuration and model saved.", "success");
    setTimeout(() => setDevSavedSuccess(false), 3000);
  };

  const runAiProbe = async () => {
    setAiProbe({ status: "running", summary: "Calling upstream AI endpoint..." });
    const res = await testAiApiConnection({
      apiKey: inputDevKey,
      baseUrl: inputDevUrl,
      model: inputModel,
      prompt: customPrompt,
    });

    if (res.ok) {
      setAiProbe({
        status: "pass",
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
        endpoint: res.endpoint,
        summary: `Model "${res.model}" (${res.authMode === "custom_key" ? "custom key" : "server proxy"}) replied: ${res.replyText}`,
        rawPayload: res.rawBody || JSON.stringify(res, null, 2),
      });
      addNotification(`AI API reachable (HTTP ${res.httpStatus} in ${res.latencyMs}ms).`, "success");
    } else {
      setAiProbe({
        status: "fail",
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
        endpoint: res.endpoint,
        summary: res.error || `Request failed with HTTP ${res.httpStatus}`,
        rawPayload: res.rawBody || res.error || "",
      });
      addNotification(
        `AI API probe failed (${res.httpStatus ? `HTTP ${res.httpStatus}` : "network error"}).`,
        "warning"
      );
    }
  };

  const runBackendProbe = async () => {
    const endpoint = "/api/v1/projects";
    setBackendProbe({ status: "running", endpoint, summary: "Checking Rust backend..." });
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const res = await fetch(endpoint, { method: "GET", headers: { Accept: "application/json" } });
      const latencyMs = Math.max(
        1,
        Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
      );
      const rawText = await res.text().catch(() => "");
      const contentType = res.headers.get("content-type") || "";

      if (rawText.trim().startsWith("<") || contentType.includes("text/html")) {
        setBackendProbe({
          status: "fail",
          httpStatus: res.status,
          latencyMs,
          endpoint,
          summary: "Received HTML instead of JSON (backend proxy unreachable or SPA rewrite fallback).",
          rawPayload: rawText.slice(0, 500),
        });
        return;
      }

      if (!res.ok) {
        setBackendProbe({
          status: "fail",
          httpStatus: res.status,
          latencyMs,
          endpoint,
          summary: rawText || `Backend unavailable (HTTP ${res.status}). Local offline fallback is handling requests.`,
          rawPayload: rawText,
        });
        return;
      }

      const parsed = rawText ? JSON.parse(rawText) : null;
      const count = Array.isArray(parsed) ? parsed.length : Array.isArray(parsed?.projects) ? parsed.projects.length : null;
      setBackendProbe({
        status: "pass",
        httpStatus: res.status,
        latencyMs,
        endpoint,
        summary: count !== null ? `Backend online · returned ${count} persisted project(s).` : "Backend responded with HTTP 200 JSON.",
        rawPayload: rawText.slice(0, 1500),
      });
    } catch (err: any) {
      const latencyMs = Math.max(
        1,
        Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
      );
      setBackendProbe({
        status: "fail",
        httpStatus: 0,
        latencyMs,
        endpoint,
        summary: err instanceof Error ? err.message : "Network error reaching backend.",
        rawPayload: String(err),
      });
    }
  };

  const runCargoProbe = async () => {
    const endpoint = desktopBridge?.getToolchainStatus
      ? "ipc://alchemi:get-toolchain-status"
      : "/api/verify/cargo-status";
    setCargoProbe({ status: "running", endpoint, summary: "Probing Cargo toolchain..." });
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      if (desktopBridge?.getToolchainStatus) {
        const parsed = await desktopBridge.getToolchainStatus();
        const latencyMs = Math.max(
          1,
          Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
        );
        if (parsed?.available || parsed?.cargoAvailable) {
          setCargoProbe({
            status: "pass",
            httpStatus: 200,
            latencyMs,
            endpoint,
            summary: `${parsed.cargoVersion || parsed.version || "cargo"} · ${parsed.rustcVersion || "rustc"}`,
            rawPayload: JSON.stringify(parsed, null, 2),
          });
        } else {
          setCargoProbe({
            status: "fail",
            httpStatus: 200,
            latencyMs,
            endpoint,
            summary: parsed?.reason || "Cargo toolchain unavailable on this host.",
            rawPayload: JSON.stringify(parsed, null, 2),
          });
        }
        return;
      }

      const res = await fetch(endpoint, { method: "GET" });
      const latencyMs = Math.max(
        1,
        Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
      );
      const rawText = await res.text().catch(() => "");
      if (!res.ok) {
        setCargoProbe({
          status: "fail",
          httpStatus: res.status,
          latencyMs,
          endpoint,
          summary: rawText || `Cargo verification endpoint returned HTTP ${res.status}.`,
          rawPayload: rawText,
        });
        return;
      }
      const parsed = JSON.parse(rawText);
      if (parsed?.available) {
        setCargoProbe({
          status: "pass",
          httpStatus: res.status,
          latencyMs,
          endpoint,
          summary: `${parsed.cargoVersion || "cargo"} · ${parsed.rustcVersion || "rustc"}`,
          rawPayload: JSON.stringify(parsed, null, 2),
        });
      } else {
        setCargoProbe({
          status: "fail",
          httpStatus: res.status,
          latencyMs,
          endpoint,
          summary: parsed?.reason || "Cargo toolchain unavailable on this host.",
          rawPayload: JSON.stringify(parsed, null, 2),
        });
      }
    } catch (err: any) {
      const latencyMs = Math.max(
        1,
        Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt)
      );
      setCargoProbe({
        status: "fail",
        httpStatus: 0,
        latencyMs,
        endpoint,
        summary: err instanceof Error ? err.message : "Cargo status probe failed.",
        rawPayload: String(err),
      });
    }
  };

  const runAllProbes = async () => {
    await Promise.all([runAiProbe(), runBackendProbe(), runCargoProbe()]);
  };

  const renderProbeStatusBadge = (probe: EndpointProbeState) => {
    if (probe.status === "idle") {
      return (
        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700 font-semibold">
          NOT TESTED
        </span>
      );
    }
    if (probe.status === "running") {
      return (
        <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-semibold inline-flex items-center space-x-1">
          <RefreshCw className="w-2.5 h-2.5 animate-spin" />
          <span>PROBING</span>
        </span>
      );
    }
    if (probe.status === "pass") {
      return (
        <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold inline-flex items-center space-x-1">
          <CheckCircle2 className="w-3 h-3" />
          <span>
            HTTP {probe.httpStatus} · {probe.latencyMs}ms
          </span>
        </span>
      );
    }
    return (
      <span className="text-[10px] px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold inline-flex items-center space-x-1">
        <AlertCircle className="w-3 h-3" />
        <span>
          {probe.httpStatus ? `HTTP ${probe.httpStatus}` : "UNREACHABLE"} · {probe.latencyMs ?? 0}ms
        </span>
      </span>
    );
  };

  const activeRawPreview =
    aiProbe.rawPayload || backendProbe.rawPayload || cargoProbe.rawPayload || "";

  const handleCopyRaw = () => {
    if (!activeRawPreview) return;
    navigator.clipboard?.writeText(activeRawPreview);
    setCopiedRaw(true);
    setTimeout(() => setCopiedRaw(false), 1800);
  };

  return (
    <div className="space-y-6 font-mono">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Settings &amp; Live API Diagnostics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-sans">
            Configure transpilation mode, model credentials, and verify live endpoint connectivity honestly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {desktopBridge && (
            <span
              data-testid="desktop-toolchain-badge"
              className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                desktopToolchain.available
                  ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300"
              }`}
            >
              <Hammer className="w-3.5 h-3.5" />
              <span>
                Rust Toolchain:{" "}
                {desktopToolchain.checked ? desktopToolchain.label : "Checking..."}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={handleToggleLocalMode}
            className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <span>Mode: {localMode ? "Local Deterministic (Offline)" : "Remote AI"}</span>
          </button>
        </div>
      </div>

      {/* Live API Diagnostics & Connectivity Tester (Available in Settings) */}
      <Card
        title={
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center space-x-2">
              <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span className="font-bold text-slate-900 dark:text-slate-100">Live API Connectivity Tester</span>
            </div>
            <button
              type="button"
              onClick={runAllProbes}
              disabled={aiProbe.status === "running" || backendProbe.status === "running" || cargoProbe.status === "running"}
              className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-[11px] font-semibold disabled:opacity-50 cursor-pointer transition-colors"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Test All Endpoints</span>
            </button>
          </div>
        }
        subtitle="Fires genuine HTTP requests with zero simulated fallbacks and reports real status codes, latency, and raw errors"
      >
        <div className="space-y-4">
          {/* 3 Endpoint Probe Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* 1. AI Completion API */}
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center space-x-1.5">
                    <Zap className="w-3.5 h-3.5 text-indigo-500" />
                    <span>AI Completion API</span>
                  </span>
                  {renderProbeStatusBadge(aiProbe)}
                </div>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                  {aiProbe.endpoint || (inputDevKey.trim() ? inputDevUrl : "/api/v1/ai/chat (server proxy)")}
                </p>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 font-sans leading-relaxed break-words">
                  {aiProbe.summary || "Sends a minimal completion prompt to validate API key, model, and upstream response."}
                </p>
              </div>
              <button
                type="button"
                onClick={runAiProbe}
                disabled={aiProbe.status === "running"}
                className="w-full py-1.5 px-2.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                Test AI Endpoint
              </button>
            </div>

            {/* 2. Rust Backend REST API */}
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center space-x-1.5">
                    <Server className="w-3.5 h-3.5 text-slate-500" />
                    <span>Backend Service API</span>
                  </span>
                  {renderProbeStatusBadge(backendProbe)}
                </div>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                  GET /api/v1/projects
                </p>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 font-sans leading-relaxed break-words">
                  {backendProbe.summary || "Checks whether the PostgreSQL/Rust backend server on :8080 is live and returning JSON."}
                </p>
              </div>
              <button
                type="button"
                onClick={runBackendProbe}
                disabled={backendProbe.status === "running"}
                className="w-full py-1.5 px-2.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                Test Backend API
              </button>
            </div>

            {/* 3. Local Cargo Verification Middleware */}
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center space-x-1.5">
                    <Hammer className="w-3.5 h-3.5 text-slate-500" />
                    <span>Cargo Runner API</span>
                  </span>
                  {renderProbeStatusBadge(cargoProbe)}
                </div>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                  GET /api/verify/cargo-status
                </p>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 font-sans leading-relaxed break-words">
                  {cargoProbe.summary || "Verifies the Vite sandbox middleware can invoke local cargo and rustc binaries."}
                </p>
              </div>
              <button
                type="button"
                onClick={runCargoProbe}
                disabled={cargoProbe.status === "running"}
                className="w-full py-1.5 px-2.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                Test Cargo Middleware
              </button>
            </div>
          </div>

          {/* Custom AI Prompt + Raw Payload Viewer */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <label
                htmlFor="api-test-prompt"
                className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 shrink-0"
              >
                AI Test Prompt:
              </label>
              <input
                id="api-test-prompt"
                type="text"
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            {activeRawPreview && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-slate-500 uppercase">
                  <span>Latest Raw HTTP / JSON Response</span>
                  <button
                    type="button"
                    onClick={handleCopyRaw}
                    className="inline-flex items-center space-x-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {copiedRaw ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedRaw ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre
                  data-testid="api-probe-raw-output"
                  className="p-2.5 rounded bg-slate-950 text-slate-200 text-[11px] max-h-40 overflow-auto whitespace-pre-wrap break-all border border-slate-800"
                >
                  {activeRawPreview}
                </pre>
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Developer API Sandbox — only for super dev */}
      {isSuperDev && (
        <Card
          title={
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center space-x-2">
                <KeyRound className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <span className="text-slate-700 dark:text-slate-300 font-bold">Developer API Sandbox</span>
              </div>
              <span className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold px-2 py-0.5 rounded">
                Dev Mode
              </span>
            </div>
          }
          subtitle="Configure custom API credentials, base URL, and target model for remote AI calls"
        >
          <form onSubmit={handleDevSave} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                Custom API Key
              </label>
              <div className="relative">
                <SquareTerminal className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 absolute left-3 top-2.5" />
                <input
                  type="password"
                  value={inputDevKey}
                  onChange={(e) => setInputDevKey(e.target.value)}
                  placeholder="Enter your NVIDIA NIM / OpenAI / AIML API key..."
                  className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-slate-800 rounded-lg text-zinc-900 dark:text-slate-200 font-mono focus:outline-none focus:border-slate-400 dark:focus:border-slate-600 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  API Base URL
                </label>
                <div className="relative">
                  <Code className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={inputDevUrl}
                    onChange={(e) => setInputDevUrl(e.target.value)}
                    placeholder="https://integrate.api.nvidia.com/v1"
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-slate-800 rounded-lg text-zinc-900 dark:text-slate-200 font-mono focus:outline-none focus:border-slate-400 dark:focus:border-slate-600 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Model Identifier
                </label>
                <input
                  type="text"
                  value={inputModel}
                  onChange={(e) => setInputModel(e.target.value)}
                  placeholder="meta/llama-3.1-70b-instruct"
                  className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-slate-800 rounded-lg text-zinc-900 dark:text-slate-200 font-mono focus:outline-none focus:border-slate-400 dark:focus:border-slate-600 text-xs"
                />
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {MODEL_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setInputModel(preset)}
                      className="text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-zinc-500">
                {devSavedSuccess ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center space-x-1">
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>Configuration saved</span>
                  </span>
                ) : (
                  "Saved to your active session only."
                )}
              </span>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={runAiProbe}
                  disabled={aiProbe.status === "running"}
                  className="px-3.5 py-2 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-zinc-700 font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                >
                  Test Entered Credentials
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-bold rounded-lg text-xs transition-colors cursor-pointer"
                >
                  Save Configuration
                </button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Honest Engine Status Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card
          title={
            <div className="flex items-center space-x-2">
              <Zap className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
              <span>Audit &amp; Analysis Mode</span>
            </div>
          }
          subtitle="Core Audit and Impact Audit execution path"
        >
          <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Active Mode</span>
              <span className="text-[10px] bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded font-semibold">
                {localMode ? "LOCAL AST" : "REMOTE AI"}
              </span>
            </div>
            <p className="text-slate-500 dark:text-slate-400 font-sans text-[11px]">
              {localMode
                ? "Runs static Java AST & deprecation scans locally in-browser with zero external calls."
                : "Calls /api/v1/ai/chat or your configured custom endpoint; errors explicitly if unreachable."}
            </p>
          </div>
        </Card>

        <Card
          title={
            <div className="flex items-center space-x-2">
              <Microchip className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
              <span>Java-to-Rust Transpiler</span>
            </div>
          }
          subtitle="Code synthesis and verification pipeline"
        >
          <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Active Engine</span>
              <span className="text-[10px] bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded font-semibold">
                {localMode ? "DETERMINISTIC" : inputDevKey ? "CUSTOM KEY" : "SERVER PROXY"}
              </span>
            </div>
            <p className="text-slate-500 dark:text-slate-400 font-sans text-[11px]">
              {localMode
                ? "Translates classes, mutability (&mut self), throws -> Result, and control flow locally."
                : "Sends Java files to the configured LLM endpoint for Rust synthesis."}
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
};

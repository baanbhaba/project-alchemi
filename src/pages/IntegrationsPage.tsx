import React, { useEffect, useState } from "react";
import { Cable, SquareTerminal, CircleCheckBig, ClipboardCopy, RefreshCw } from "lucide-react";
import { Card } from "../components/common/Card";
import { useAuthStore } from "../store/useAuthStore";
import { getDesktopBridge } from "../lib/desktop";

interface ProbeStatus {
  cargoAvailable: boolean | null;
  cargoDetail: string;
  apiReachable: boolean | null;
}

export const IntegrationsPage: React.FC = () => {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [probe, setProbe] = useState<ProbeStatus>({
    cargoAvailable: null,
    cargoDetail: "Not checked",
    apiReachable: null,
  });
  const { devApiKey } = useAuthStore();

  const origin =
    typeof window !== "undefined" && window.location.origin.startsWith("http")
      ? window.location.origin
      : "http://localhost:5173";

  const isLocalMode =
    typeof localStorage !== "undefined" ? localStorage.getItem("alchemi_local_mode") !== "false" : true;

  const runProbes = async () => {
    setIsProbing(true);
    try {
      const desktop = getDesktopBridge();
      const [cargoRes, apiRes] = await Promise.all([
        desktop?.getToolchainStatus
          ? desktop.getToolchainStatus().catch(() => null)
          : fetch("/api/verify/cargo-check", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code: "pub fn _ping() {}" }),
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
        fetch("/api/projects")
          .then((r) => r.ok)
          .catch(() => false),
      ]);

      setProbe({
        cargoAvailable: Boolean(cargoRes?.available),
        cargoDetail: cargoRes?.available
          ? "System cargo detected on PATH"
          : cargoRes?.reason || "Middleware unavailable",
        apiReachable: Boolean(apiRes),
      });
    } finally {
      setIsProbing(false);
    }
  };

  useEffect(() => {
    runProbes();
  }, []);

  const endpoints = [
    {
      name: "AI Chat Proxy",
      url: `${origin}/api/v1/ai/chat`,
      method: "POST",
      status: devApiKey ? "Custom Key Set" : "Requires Env Key",
      description: "Server-side AI proxy (uses NVIDIA_API_KEY / AIML_API_KEY or Developer Sandbox key).",
    },
    {
      name: "Local Cargo Check Middleware",
      url: `${origin}/api/verify/cargo-check`,
      method: "POST",
      status: probe.cargoAvailable === null ? "Checking..." : probe.cargoAvailable ? "Available" : "Unavailable",
      description: probe.cargoDetail,
    },
    {
      name: "Projects Persistence API",
      url: `${origin}/api/projects`,
      method: "GET / POST",
      status: probe.apiReachable === null ? "Checking..." : probe.apiReachable ? "Connected" : "Offline",
      description: "Serverless Prisma/PostgreSQL project store (falls back to browser storage when offline).",
    },
  ];

  const handleCopy = (url: string, idx: number) => {
    navigator.clipboard.writeText(url).then(() => {
      setCopiedIndex(idx);
      setTimeout(() => setCopiedIndex(null), 2000);
    });
  };

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Integrations & Endpoints
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Live status of local runtime engines and workspace API endpoints.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <span className="inline-flex items-center px-3 py-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-200">
            Mode: {isLocalMode ? "Local Deterministic" : "Remote AI"}
          </span>
          <button
            type="button"
            onClick={runProbes}
            disabled={isProbing}
            className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? "animate-spin" : ""}`} />
            <span>Re-check</span>
          </button>
        </div>
      </div>

      {/* Runtime Engines */}
      <Card
        title={
          <div className="flex items-center space-x-2">
            <SquareTerminal className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            <span>Local Runtime Modules</span>
          </div>
        }
        subtitle="Built-in analyzers and transpilers running directly in this workspace"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">Deterministic Java→Rust Transpiler</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold">
                {isLocalMode ? "ACTIVE" : "STANDBY"}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              In-browser brace-aware transpiler for Java classes, collections, mutability, and control flow.
            </p>
          </div>

          <div className="p-4 bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">System Rust Toolchain (cargo)</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold">
                {probe.cargoAvailable === null ? "CHECKING" : probe.cargoAvailable ? "DETECTED" : "NOT FOUND"}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{probe.cargoDetail}</p>
          </div>
        </div>
      </Card>

      {/* Real API Endpoints */}
      <Card
        title={
          <div className="flex items-center space-x-2">
            <Cable className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            <span>Workspace Endpoints (Live Probed)</span>
          </div>
        }
        subtitle="Real endpoints implemented in api/ and vite.config.ts"
      >
        <div className="space-y-3">
          {endpoints.map((ep, idx) => (
            <div
              key={idx}
              className="p-4 bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-lg"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center space-x-2 flex-wrap gap-1">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 text-xs">{ep.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-mono">
                      {ep.method}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-medium">
                      {ep.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{ep.description}</p>
                  <code className="text-[11px] text-slate-500 dark:text-slate-400 block truncate font-mono">
                    {ep.url}
                  </code>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(ep.url, idx)}
                  className="inline-flex items-center space-x-1.5 px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors shrink-0 cursor-pointer"
                  aria-label={`Copy URL for ${ep.name}`}
                >
                  {copiedIndex === idx ? (
                    <>
                      <CircleCheckBig className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5 text-slate-400" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};

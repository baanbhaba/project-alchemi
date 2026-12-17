import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  FlaskConical,
  Play,
  Hammer,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileCode2,
  CloudDownload,
  RotateCcw,
  ArrowLeft,
} from "lucide-react";
import { getBlueprint, getProjectDetails, getProjectSourceCode, getTransformedCode } from "../api/client";
import { Card } from "../components/common/Card";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { ErrorState } from "../components/common/ErrorState";
import { CargoTerminal, type TerminalLine } from "../components/testing/CargoTerminal";
import { useUiStore } from "../store/useUiStore";
import {
  transpileJavaProject,
  type CrateDependency,
  type TranspileDiagnostic,
} from "../lib/deterministicTranspiler";
import { buildCargoTomlContent, downloadRustCrateZip } from "../utils/exportRustCode";
import { runAllVerificationAgents, calculateVerificationReadiness } from "../lib/verification";
import { getDesktopBridge } from "../lib/desktop";

interface CargoStatusResponse {
  available: boolean;
  cargoVersion?: string;
  rustcVersion?: string;
  reason?: string;
}

interface CargoCompilerDiag {
  level: string;
  code?: string;
  message: string;
  file?: string;
  line?: number;
  rendered?: string;
}

interface CargoTestCase {
  name: string;
  status: "ok" | "failed" | "ignored";
}

interface CargoRunResponse {
  available: boolean;
  cargoVersion?: string;
  mode?: "check" | "test";
  success?: boolean;
  exitCode?: number;
  durationMs?: number;
  diagnostics?: CargoCompilerDiag[];
  tests?: CargoTestCase[];
  stdout?: string;
  stderr?: string;
  reason?: string;
  error?: string;
}

function extractImplBlock(code: string, structName: string): string {
  const marker = `impl ${structName}`;
  const idx = code.indexOf(marker);
  if (idx < 0) return "";
  const openIdx = code.indexOf("{", idx);
  if (openIdx < 0) return "";
  let depth = 0;
  for (let i = openIdx; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}") {
      depth--;
      if (depth === 0) return code.slice(openIdx + 1, i);
    }
  }
  return code.slice(openIdx + 1, Math.min(code.length, openIdx + 3000));
}

function defaultRustArgForType(rawType: string): string | null {
  const t = rawType.trim();
  if (["i32", "i64", "i16", "i8", "u8", "u16", "u32", "u64", "usize", "isize"].includes(t)) return "1";
  if (["f64", "f32"].includes(t)) return "10.0";
  if (t === "bool") return "true";
  if (t === "&str") return '"sample"';
  if (t === "String") return '"sample".to_string()';
  if (t.startsWith("Option<")) return "None";
  if (t === "Vec<u8>") return 'b"sample".to_vec()';
  return null;
}

function synthesizeArgsFromParams(paramStr: string): { isInstance: boolean; isMut: boolean; args: string[] } | null {
  const parts = paramStr
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  let isInstance = false;
  let isMut = false;
  const valueParams: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (i === 0 && (p === "&self" || p === "&mut self" || p === "self" || p === "mut self")) {
      isInstance = true;
      isMut = p.includes("mut");
      continue;
    }
    valueParams.push(p);
  }

  const args: string[] = [];
  for (const vp of valueParams) {
    const colonIdx = vp.indexOf(":");
    if (colonIdx < 0) return null;
    const ty = vp.slice(colonIdx + 1).trim();
    const val = defaultRustArgForType(ty);
    if (val === null) return null;
    args.push(val);
  }
  return { isInstance, isMut, args };
}

function buildStarterRustTests(crateFiles: Record<string, string>): string {
  const allCode = Object.entries(crateFiles)
    .filter(([k]) => k.endsWith(".rs"))
    .map(([, v]) => v)
    .join("\n");

  const structMatches = [...allCode.matchAll(/pub struct ([A-Za-z0-9_]+)\s*\{/g)];
  const testBlocks: string[] = [];
  const seenStructs = new Set<string>();

  for (const m of structMatches) {
    if (testBlocks.length >= 12) break;
    const name = m[1];
    if (name === "AppState" || seenStructs.has(name)) continue;
    seenStructs.add(name);

    const implBody = extractImplBlock(allCode, name);
    if (!implBody) continue;

    const fnMatches = [...implBody.matchAll(/pub\s+(?:async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)(?:\s*->\s*([^{]+))?\s*\{/g)];
    const newFn = fnMatches.find((fm) => fm[1] === "new");
    const ctorSynth = newFn ? synthesizeArgsFromParams(newFn[2]) : null;
    if (!ctorSynth || ctorSynth.isInstance) continue;

    const fnSnake = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    const callLines: string[] = [];
    let needsMut = false;

    for (const fm of fnMatches) {
      if (callLines.length >= 3) break;
      const mName = fm[1];
      const retType = (fm[3] || "").trim();
      const isAsync = /\bpub\s+async\s+fn\b/.test(fm[0]);
      if (mName === "new" || mName === "finalize" || isAsync) continue;
      const synth = synthesizeArgsFromParams(fm[2]);
      if (!synth) continue;
      const callExpr = synth.isInstance
        ? `instance.${mName}(${synth.args.join(", ")})`
        : `${name}::${mName}(${synth.args.join(", ")})`;
      if (synth.isInstance && synth.isMut) needsMut = true;

      callLines.push(`        let _res_${mName} = ${callExpr};`);
      if (retType.startsWith("Result<")) {
        callLines.push(`        assert!(_res_${mName}.is_ok() || _res_${mName}.is_err());`);
      } else if (["i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64", "f32", "f64"].includes(retType)) {
        callLines.push(`        assert!((_res_${mName} as f64).is_finite());`);
      }
    }

    const bindKw = needsMut ? "let mut instance" : "let instance";
    const lines = [
      `    #[test]`,
      `    fn verify_${fnSnake}() {`,
      `        ${bindKw} = ${name}::new(${ctorSynth.args.join(", ")});`,
      ...callLines,
      ...(callLines.length === 0 ? [`        let _ = &instance;`] : []),
      `    }`,
    ];
    testBlocks.push(lines.join("\n"));
  }

  const testCases =
    testBlocks.length > 0
      ? testBlocks.join("\n\n")
      : `    #[test]\n    fn crate_compiles_smoke() {\n        assert_eq!(2 + 2, 4);\n    }`;

  return `// Auto-generated sanity & non-panic harness (replace sample inputs with exact domain assert_eq! checks)\n#[cfg(test)]\nmod alchemi_tests {\n    use super::*;\n\n${testCases}\n}`;
}

export const TestingPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { addNotification } = useUiStore();

  const { data: projectDetails, isLoading: isProjectLoading, isError, error, refetch } = useQuery({
    queryKey: ["project-details", id],
    queryFn: () => getProjectDetails(id || ""),
    enabled: !!id,
  });

  const { data: blueprint, isLoading: isBlueprintLoading } = useQuery({
    queryKey: ["blueprint", id],
    queryFn: () => getBlueprint(id || ""),
    enabled: !!id,
  });

  const [toolchain, setToolchain] = useState<CargoStatusResponse | null>(null);
  const [crateFiles, setCrateFiles] = useState<Record<string, string>>({});
  const [cargoToml, setCargoToml] = useState<string>("");
  const [transpileDiags, setTranspileDiags] = useState<Array<TranspileDiagnostic & { file: string }>>([]);
  const [selectedFile, setSelectedFile] = useState<string>("src/lib.rs");
  const [testCode, setTestCode] = useState<string>("");
  const [isRunning, setIsRunning] = useState<"check" | "test" | null>(null);
  const [cargoResult, setCargoResult] = useState<CargoRunResponse | null>(() => {
    if (!id || typeof sessionStorage === "undefined") return null;
    try {
      const raw = sessionStorage.getItem(`ema_cargo_result_${id}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [revision, setRevision] = useState<number>(0);

  // Probe local Cargo toolchain availability
  useEffect(() => {
    let mounted = true;
    const desktop = getDesktopBridge();
    const probePromise = desktop?.getToolchainStatus
      ? desktop.getToolchainStatus()
      : fetch("/api/verify/cargo-status").then((r) =>
          r.ok ? r.json() : Promise.reject(new Error("Status unavailable"))
        );

    probePromise
      .then((data: CargoStatusResponse) => {
        if (mounted) setToolchain(data);
      })
      .catch(() => {
        if (mounted) {
          setToolchain({
            available: false,
            reason: "Cargo verification middleware unavailable in current environment.",
          });
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const javaSources = useMemo(() => {
    if (!id) return {};
    return getProjectSourceCode(id);
  }, [id]);

  const combinedJavaCode = useMemo(
    () => Object.values(javaSources).join("\n\n"),
    [javaSources]
  );

  // Build crate files deterministically from Java sources or existing Blueprint Rust outputs
  useEffect(() => {
    if (!id) return;
    const hasJava = Object.keys(javaSources).some((k) => k.endsWith(".java") && javaSources[k].trim().length > 0);

    if (hasJava) {
      const res = transpileJavaProject(javaSources);
      const files: Record<string, string> = {
        "src/lib.rs": res.libRs,
      };
      for (const [modPath, modContent] of Object.entries(res.modFiles)) {
        files[modPath] = modContent;
      }
      for (const m of res.modules) {
        files[m.relativePath] = m.rustCode;
      }
      const combinedRust = Object.values(files).join("\n");
      const toml = buildCargoTomlContent(projectDetails?.name || id, res.requiredCrates, combinedRust);
      setCrateFiles(files);
      setCargoToml(toml);
      setTranspileDiags(res.diagnostics);
      setSelectedFile((prev) => (files[prev] ? prev : res.modules[0]?.relativePath || "src/lib.rs"));
      setTestCode((prev) => prev || buildStarterRustTests(files));
      return;
    }

    // Fallback: assemble from blueprint steps / stored transformed code
    const steps = blueprint?.steps || [];
    const chunks: string[] = [];
    const extraCrates: CrateDependency[] = [];
    for (const s of steps) {
      const code = getTransformedCode(id, s.id) || s.target_pattern || "";
      if (code.trim() && !code.includes("Click 'Transform Step'")) {
        chunks.push(code);
      }
    }
    if (chunks.length === 0) {
      const stored = getTransformedCode(id);
      if (stored.trim()) chunks.push(stored);
    }

    const libCode =
      chunks.length > 0
        ? chunks.join("\n\n")
        : "// No transformed Rust code found yet for this project.\n// Run Blueprint transformations or paste Rust code here to test.\n";
    const files: Record<string, string> = { "src/lib.rs": libCode };
    setCrateFiles(files);
    setCargoToml(buildCargoTomlContent(projectDetails?.name || id, extraCrates, libCode));
    setTranspileDiags([]);
    setSelectedFile("src/lib.rs");
    setTestCode((prev) => prev || buildStarterRustTests(files));
  }, [id, javaSources, blueprint, projectDetails?.name, revision]);

  const combinedRustCode = useMemo(() => {
    return Object.entries(crateFiles)
      .filter(([k]) => k.endsWith(".rs"))
      .map(([, v]) => v)
      .join("\n\n");
  }, [crateFiles]);

  // Run 5-agent static verification live on current crate
  const [staticScore, setStaticScore] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    if (!combinedRustCode.trim()) {
      setStaticScore(null);
      return;
    }
    runAllVerificationAgents(combinedJavaCode, combinedRustCode, {
      fileName: projectDetails?.name || id || "lib.rs",
      cargoToml,
      relatedFiles: crateFiles,
    })
      .then((results) => {
        if (!active) return;
        const readiness = calculateVerificationReadiness(results);
        setStaticScore(readiness.overall);
      })
      .catch(() => {
        if (active) setStaticScore(null);
      });
    return () => {
      active = false;
    };
  }, [combinedJavaCode, combinedRustCode, cargoToml, crateFiles, projectDetails?.name, id]);

  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([
    { id: "init-1", kind: "info", text: "ALCHEMI Rust Sandbox Terminal ready. Type 'help', 'ls', 'cargo check', or 'cargo test'." },
  ]);
  const [activeCommand, setActiveCommand] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const appendLines = (items: Array<{ kind: TerminalLine["kind"]; text: string }>) => {
    setTerminalLines((prev) => [
      ...prev.slice(-400),
      ...items.map((item, idx) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${idx}`,
        kind: item.kind,
        text: item.text,
      })),
    ]);
  };

  const applyCargoOutcome = (data: CargoRunResponse, modeLabel: string) => {
    setCargoResult(data);
    if (id && typeof sessionStorage !== "undefined") {
      try {
        sessionStorage.setItem(`ema_cargo_result_${id}`, JSON.stringify(data));
      } catch {}
    }

    if (!data.available) {
      addNotification(data.reason || "Cargo toolchain is unavailable on this host.", "warning");
    } else if (data.success) {
      addNotification(
        data.mode === "test"
          ? `cargo test passed (${data.tests?.length || 0} test(s) in ${data.durationMs ?? 0}ms).`
          : `${modeLabel} passed (${data.durationMs ?? 0}ms).`,
        "success"
      );
    } else {
      addNotification(`${modeLabel} reported compilation or test failures.`, "warning");
    }
  };

  const handleRunCommand = async (rawCommand: string) => {
    const cmd = rawCommand.trim();
    if (!cmd) return;

    if (cmd === "clear") {
      setTerminalLines([]);
      return;
    }

    appendLines([{ kind: "cmd", text: `$ ${cmd}` }]);

    if (cmd === "help") {
      appendLines([
        { kind: "info", text: "Supported commands:" },
        { kind: "info", text: "  cargo check                 Compile-check all crate modules + tests" },
        { kind: "info", text: "  cargo test [-- --nocapture] Compile and run #[cfg(test)] harness" },
        { kind: "info", text: "  cargo clippy / cargo run    Run Rust linter or binary entrypoint" },
        { kind: "info", text: "  ls                          List files in the generated crate" },
        { kind: "info", text: "  cat <path>                  Print file content (e.g. cat Cargo.toml)" },
        { kind: "info", text: "  clear                       Clear terminal output" },
      ]);
      return;
    }

    if (cmd === "ls") {
      const allPaths = ["Cargo.toml", ...Object.keys(crateFiles).sort()];
      appendLines(allPaths.map((p) => ({ kind: "stdout" as const, text: p })));
      return;
    }

    if (cmd.startsWith("cat ")) {
      const target = cmd.slice(4).trim();
      const content = target === "Cargo.toml" ? cargoToml : crateFiles[target];
      if (content === undefined) {
        appendLines([{ kind: "error", text: `cat: ${target}: No such file in crate` }]);
      } else {
        appendLines(content.split("\n").map((line) => ({ kind: "stdout" as const, text: line })));
      }
      return;
    }

    const isTestCmd = /\btest\b/.test(cmd);
    const runMode: "check" | "test" = isTestCmd ? "test" : "check";
    const includeTests = isTestCmd || /\bcheck\b/.test(cmd);
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(runMode);
    setActiveCommand(cmd);

    try {
      const desktop = getDesktopBridge();
      if (desktop?.checkRustCode) {
        const data = (await desktop.checkRustCode({
          command: cmd,
          files: crateFiles,
          cargoToml,
          mode: runMode,
          testCode: includeTests ? testCode : undefined,
        })) as CargoRunResponse;
        const rawLines = [data.stdout, data.stderr]
          .filter(Boolean)
          .join("\n")
          .split("\n")
          .filter((l) => l.length > 0);
        if (rawLines.length > 0) {
          appendLines(
            rawLines.map((text) => ({
              kind: /\btest\s+\S+\s+\.\.\.\s+ok\b/.test(text)
                ? ("success" as const)
                : /\berror|\bFAILED\b/.test(text)
                ? ("error" as const)
                : ("stdout" as const),
              text,
            }))
          );
        } else if (!data.available) {
          appendLines([{ kind: "error", text: data.reason || "Cargo toolchain unavailable." }]);
        }
        applyCargoOutcome(data, cmd);
        return;
      }

      const response = await fetch("/api/verify/cargo-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          command: cmd,
          files: crateFiles,
          cargoToml,
          testCode: includeTests ? testCode : undefined,
        }),
      });

      const contentType = response.headers.get("content-type") || "";
      if (response.ok && contentType.includes("application/x-ndjson") && response.body?.getReader) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split("\n");
          buffer = chunks.pop() ?? "";

          for (const rawLine of chunks) {
            if (!rawLine.trim()) continue;
            try {
              const ev = JSON.parse(rawLine);
              if (ev.type === "stdout" || ev.type === "stderr") {
                const text = String(ev.line ?? "");
                const kind: TerminalLine["kind"] =
                  /\berror(?:\[E\d+\])?:|\bFAILED\b/.test(text)
                    ? "error"
                    : /\btest\s+\S+\s+\.\.\.\s+ok\b/.test(text)
                    ? "success"
                    : ev.type;
                appendLines([{ kind, text }]);
              } else if (ev.type === "done") {
                applyCargoOutcome(ev, cmd);
                appendLines([
                  {
                    kind: ev.success ? "success" : "error",
                    text: `[exit ${ev.exitCode ?? 0} in ${ev.durationMs ?? 0}ms]`,
                  },
                ]);
              }
            } catch {}
          }
        }
        return;
      }

      // Non-streaming fallback (e.g., if /api/verify/cargo-stream isn't mocked or returns JSON)
      if (!response.ok) {
        const errData = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        if (errData?.error) {
          appendLines([{ kind: "error", text: errData.error }]);
          addNotification(errData.error, "warning");
          return;
        }
      }

      const fallbackEndpoint = isTestCmd ? "/api/verify/cargo-test" : "/api/verify/cargo-check";
      const fallbackRes = await fetch(fallbackEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          files: crateFiles,
          cargoToml,
          testCode: isTestCmd ? testCode : undefined,
        }),
      });
      const data: CargoRunResponse = await fallbackRes.json();
      const rawLines = [data.stdout, data.stderr]
        .filter(Boolean)
        .join("\n")
        .split("\n")
        .filter((l) => l.length > 0);
      if (rawLines.length > 0) {
        appendLines(
          rawLines.map((text) => ({
            kind: /\btest\s+\S+\s+\.\.\.\s+ok\b/.test(text)
              ? ("success" as const)
              : /\berror|\bFAILED\b/.test(text)
              ? ("error" as const)
              : ("stdout" as const),
            text,
          }))
        );
      } else if (!data.available) {
        appendLines([{ kind: "error", text: data.reason || "Cargo toolchain unavailable." }]);
      }
      applyCargoOutcome(data, cmd);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        appendLines([{ kind: "info", text: "[cancelled by user]" }]);
      } else {
        const msg = err?.message || "Unknown error";
        appendLines([{ kind: "error", text: `Execution failed: ${msg}` }]);
        addNotification(`Failed to execute ${cmd}: ${msg}`, "warning");
      }
    } finally {
      abortRef.current = null;
      setIsRunning(null);
      setActiveCommand(null);
    }
  };

  const handleRunCargo = (mode: "check" | "test") => {
    void handleRunCommand(mode === "test" ? "cargo test -- --nocapture" : "cargo check --tests");
  };

  if (isProjectLoading || isBlueprintLoading) {
    return (
      <LoadingSkeleton
        rows={4}
        phase="Rust Crate & Test Harness Initialization"
        description="Assembling transpiled Rust modules, Cargo manifest, and verification harness."
      />
    );
  }

  if (isError) {
    return (
      <ErrorState
        title="Failed to load Testing Workspace"
        message={error instanceof Error ? error.message : "Unable to load project"}
        onRetry={refetch}
      />
    );
  }

  const fileList = ["Cargo.toml", ...Object.keys(crateFiles).sort((a, b) => (a === "src/lib.rs" ? -1 : b === "src/lib.rs" ? 1 : a.localeCompare(b)))];
  const diagErrors = transpileDiags.filter((d) => d.severity === "error").length;
  const diagWarnings = transpileDiags.filter((d) => d.severity === "warning").length;
  const compilerErrors = (cargoResult?.diagnostics || []).filter((d) => d.level === "error");
  const passedTests = (cargoResult?.tests || []).filter((t) => t.status === "ok").length;
  const totalTests = (cargoResult?.tests || []).length;

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex items-center space-x-2.5">
            <FlaskConical className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Rust Verification &amp; Test Runner
            </h1>
            {toolchain && (
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded-md border ${
                  toolchain.available
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30"
                    : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
                }`}
              >
                {toolchain.available ? toolchain.cargoVersion || "cargo ready" : "cargo unavailable"}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Compile generated Rust crates with <code className="font-mono">cargo check</code>, run unit tests via <code className="font-mono">cargo test</code>, and inspect compiler diagnostics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setTestCode("");
              setCargoResult(null);
              setRevision((r) => r + 1);
              addNotification("Re-transpiled project Java sources into Rust crate.", "info");
            }}
            className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Re-Transpile</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadRustCrateZip(
                id || "migrated_service",
                projectDetails?.name || id || "Migrated Service",
                blueprint?.steps || [],
                { editedFiles: crateFiles, editedCargoToml: cargoToml }
              )
            }
            className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <CloudDownload className="w-3.5 h-3.5" />
            <span>Download Crate (.zip)</span>
          </button>

          <button
            type="button"
            onClick={() => handleRunCargo("check")}
            disabled={isRunning !== null || !toolchain?.available}
            className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Hammer className="w-3.5 h-3.5" />
            <span>{isRunning === "check" ? "Checking..." : "Run cargo check"}</span>
          </button>

          <button
            type="button"
            onClick={() => handleRunCargo("test")}
            disabled={isRunning !== null || !toolchain?.available}
            className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isRunning === "test" ? "Running Tests..." : "Run cargo test"}</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Crate Modules</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {Object.keys(crateFiles).length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
            {diagErrors} errors · {diagWarnings} warnings
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Static Audit Score</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {staticScore !== null ? `${staticScore}/100` : "N/A"}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            5-agent static verification
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Compiler Check</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {!cargoResult
              ? "Not Run"
              : !cargoResult.available
              ? "Unavailable"
              : compilerErrors.length === 0 && cargoResult.success
              ? "Passed"
              : `${compilerErrors.length} Error(s)`}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
            {cargoResult?.durationMs !== undefined ? `${cargoResult.durationMs}ms` : "rustc / cargo check"}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Unit Test Suite</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {cargoResult?.mode === "test" ? `${passedTests}/${totalTests}` : "Not Run"}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
            {cargoResult?.mode === "test"
              ? cargoResult.success
                ? "All tests passing"
                : "Failures detected"
              : "cargo test"}
          </div>
        </div>
      </div>

      {/* Main Split Workspace: Left = Generated Crate Editor, Right = Test Harness & Output */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Crate Files & Editable Source */}
        <div className="lg:col-span-6 space-y-4">
          <Card
            title={
              <div className="flex items-center space-x-2">
                <FileCode2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                <span>Generated Rust Crate ({fileList.length} files)</span>
              </div>
            }
            subtitle="Inspect or edit generated modules before compiling"
          >
            <div className="space-y-3">
              {/* File Tabs */}
              <div className="flex flex-wrap gap-1.5 pb-2 border-b border-slate-200 dark:border-slate-800">
                {fileList.map((filePath) => {
                  const isActive = selectedFile === filePath;
                  return (
                    <button
                      key={filePath}
                      type="button"
                      onClick={() => setSelectedFile(filePath)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        isActive
                          ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                      }`}
                    >
                      {filePath}
                    </button>
                  );
                })}
              </div>

              {/* Code Editor */}
              <textarea
                value={selectedFile === "Cargo.toml" ? cargoToml : crateFiles[selectedFile] || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (selectedFile === "Cargo.toml") {
                    setCargoToml(val);
                  } else {
                    setCrateFiles((prev) => ({ ...prev, [selectedFile]: val }));
                  }
                }}
                spellCheck={false}
                rows={18}
                aria-label={`Edit ${selectedFile}`}
                className="w-full p-3 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs leading-relaxed focus:outline-none focus:border-indigo-500 resize-y"
              />

              {/* Transpiler Diagnostics */}
              {transpileDiags.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Transpiler Diagnostics
                  </span>
                  {transpileDiags.map((d, idx) => (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-lg border text-xs flex items-start space-x-2 ${
                        d.severity === "error"
                          ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-300"
                          : "bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 font-mono text-[11px]">
                        <div className="font-semibold">
                          [{d.code}] {d.file}:{d.line}:{d.col}
                        </div>
                        <div className="font-sans">{d.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Right: Rust Test Harness + Live Output */}
        <div className="lg:col-span-6 space-y-4">
          <Card
            title={
              <div className="flex items-center space-x-2">
                <FlaskConical className="w-3.5 h-3.5 text-indigo-500" />
                <span>Rust Unit Test Harness (#[cfg(test)])</span>
              </div>
            }
            subtitle="Appended to src/lib.rs during cargo test execution"
            headerAction={
              <button
                type="button"
                onClick={() => setTestCode(buildStarterRustTests(crateFiles))}
                className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Starter Tests</span>
              </button>
            }
          >
            <textarea
              value={testCode}
              onChange={(e) => setTestCode(e.target.value)}
              spellCheck={false}
              rows={11}
              aria-label="Rust unit test harness"
              className="w-full p-3 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 font-mono text-xs leading-relaxed focus:outline-none focus:border-indigo-500 resize-y"
            />
          </Card>

          {/* Live Interactive Cargo Terminal */}
          <CargoTerminal
            lines={terminalLines}
            isRunning={isRunning !== null}
            toolchainAvailable={Boolean(toolchain?.available)}
            activeCommand={activeCommand}
            onRunCommand={(cmd) => void handleRunCommand(cmd)}
            onStop={() => abortRef.current?.abort()}
            onClear={() => setTerminalLines([])}
          />

          {/* Parsed Test & Compiler Diagnostics */}
          {cargoResult && cargoResult.available && ((cargoResult.tests?.length ?? 0) > 0 || (cargoResult.diagnostics?.length ?? 0) > 0) && (
            <Card
              title="Structured Test & Compiler Summary"
              subtitle={`Last run: cargo ${cargoResult.mode} (${cargoResult.durationMs ?? 0}ms)`}
            >
              <div className="space-y-4">
                {cargoResult.tests && cargoResult.tests.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Test Cases ({passedTests}/{totalTests} passed)
                    </div>
                    <div className="space-y-1">
                      {cargoResult.tests.map((t) => (
                        <div
                          key={t.name}
                          className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs font-mono"
                        >
                          <span className="truncate text-slate-800 dark:text-slate-200">{t.name}</span>
                          {t.status === "ok" ? (
                            <span className="inline-flex items-center space-x-1 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>PASS</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 text-rose-600 dark:text-rose-400 font-semibold shrink-0">
                              <XCircle className="w-3.5 h-3.5" />
                              <span>{t.status.toUpperCase()}</span>
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {cargoResult.diagnostics && cargoResult.diagnostics.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Compiler Diagnostics ({cargoResult.diagnostics.length})
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {cargoResult.diagnostics.map((d, i) => (
                        <div
                          key={i}
                          className={`p-2.5 rounded-lg border text-xs font-mono ${
                            d.level === "error"
                              ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-300"
                              : "bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                          }`}
                        >
                          <div className="font-semibold">
                            {d.level.toUpperCase()} {d.code ? `[${d.code}]` : ""}{" "}
                            {d.file ? `${d.file}${d.line ? `:${d.line}` : ""}` : ""}
                          </div>
                          <div className="font-sans mt-0.5">{d.message}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Footer Navigation */}
      <div className="pt-6 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center font-mono">
        <span className="text-xs text-slate-500">Step 6 of 6: Rust Testing &amp; Verification</span>
        <button
          type="button"
          onClick={() => navigate(`/projects/${id}/report`)}
          className="inline-flex items-center space-x-1.5 px-4 py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Report &amp; Export</span>
        </button>
      </div>
    </div>
  );
};

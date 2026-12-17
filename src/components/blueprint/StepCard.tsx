import React, { useEffect, useState, useRef } from "react";
import type {
  BlueprintStep,
  MigrationContext,
  VerificationAgentType,
  VerificationIssue,
} from "../../types/contracts";
import { Badge } from "../common/Badge";
import {
  Check,
  X,
  Edit2,
  ChevronDown,
  ChevronRight,
  TriangleAlert,
  Sparkles,
  Copy,
  CheckCheck,
  Loader2,
  Cpu,
  Terminal,
  Code2,
  Play,
  RotateCw,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  AlertCircle,
  CheckCircle2,
  Activity,
} from "lucide-react";
import { useUiStore } from "../../store/useUiStore";
import { getProjectSourceCode } from "../../api/project";
import { saveTransformedCode, getTransformedCode } from "../../api/transform";
import { updateBlueprintStep } from "../../api/review";
import {
  executeUnifiedMigration,
  retryVerification,
  getMigrationContext,
} from "../../api/orchestrator";


interface StepCardProps {
  step: BlueprintStep;
  projectId: string;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onApprove: (stepId: string) => void;
  onOpenRejectModal: (stepId: string, file: string) => void;
  onOpenEditModal: (step: BlueprintStep) => void;
  allSteps: BlueprintStep[];
}

export const StepCard: React.FC<StepCardProps> = ({
  step,
  projectId,
  isExpanded,
  onToggleExpand,
  onApprove,
  onOpenRejectModal,
  onOpenEditModal,
  allSteps,
}) => {
  const { viewedSteps, markStepViewed } = useUiStore();
  const isViewed = (viewedSteps[projectId] || []).includes(step.id);

  const [transformedRustCode, setTransformedRustCode] = useState<string | null>(null);
  const [isTransforming, setIsTransforming] = useState(false);
  const [isVerifyingOnly, setIsVerifyingOnly] = useState(false);
  const [transformError, setTransformError] = useState<string | null>(null);
  const [sourceCodeMap, setSourceCodeMap] = useState<Record<string, string>>({});
  const [migrationContext, setMigrationContext] = useState<MigrationContext | null>(null);
  const [expandedAgent, setExpandedAgent] = useState<VerificationAgentType | null>(null);

  // Enhanced UI state
  const [progress, setProgress] = useState(0);
  const [progressStage, setProgressStage] = useState("");
  const [elapsedTime, setElapsedTime] = useState(0);
  const [copiedJava, setCopiedJava] = useState(false);
  const [copiedRust, setCopiedRust] = useState(false);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    setSourceCodeMap(getProjectSourceCode(projectId));
    const stored = getTransformedCode(projectId, step.id);
    if (stored) {
      setTransformedRustCode(stored);
    } else if (
      step.target_pattern &&
      !step.target_pattern.includes("ModuleHandler") &&
      !step.target_pattern.includes("Click 'Transform Step'")
    ) {
      setTransformedRustCode(step.target_pattern);
    } else {
      const cachedCtx = getMigrationContext(projectId);
      if (cachedCtx) {
        setMigrationContext(cachedCtx);
        if (cachedCtx.generated_rust_source && allSteps.length <= 1) {
          setTransformedRustCode(cachedCtx.generated_rust_source);
        }
      }
    }
  }, [projectId, step.id, step.target_pattern, allSteps.length]);

  const codeEntries = Object.entries(sourceCodeMap);
  let rawJavaCode = sourceCodeMap[step.file_or_module];
  if (!rawJavaCode && codeEntries.length > 0) {
    const match = codeEntries.find(
      ([k]) =>
        k.toLowerCase().includes(step.file_or_module.toLowerCase()) ||
        step.file_or_module.toLowerCase().includes(k.toLowerCase())
    );
    rawJavaCode = match ? match[1] : codeEntries.map(([_, v]) => v).join("\n\n");
  }
  if (!rawJavaCode) {
    rawJavaCode = "";
  }
  const hasJavaSource = rawJavaCode.trim().length > 0;

  useEffect(() => {
    if (isExpanded && !isViewed) {
      markStepViewed(projectId, step.id);
    }
  }, [isExpanded, isViewed, markStepViewed, projectId, step.id]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const handleCardClick = () => {
    if (!isViewed) {
      markStepViewed(projectId, step.id);
    }
    onToggleExpand();
  };

  const handleCopy = (text: string, type: "java" | "rust") => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
    }
    if (type === "java") {
      setCopiedJava(true);
      setTimeout(() => setCopiedJava(false), 2000);
    } else {
      setCopiedRust(true);
      setTimeout(() => setCopiedRust(false), 2000);
    }
  };

  const handleRunTransformation = async (forceRegen: boolean = false) => {
    setIsTransforming(true);
    setTransformError(null);
    setProgress(15);
    setProgressStage("Initiating primary migration generation...");
    const startTime = Date.now();

    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000;
      setElapsedTime(Number(elapsed.toFixed(1)));
    }, 150);

    if (!hasJavaSource) {
      setTransformError(`No Java source code available for '${step.file_or_module}'.`);
      setIsTransforming(false);
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }

    try {
      const context = await executeUnifiedMigration(projectId, rawJavaCode, {
        fileName: step.file_or_module,
        forceRegenerate: forceRegen,
        onProgress: (stage, pct) => {
          setProgress(pct);
          setProgressStage(stage);
        },
      });

      setProgress(100);
      setProgressStage("Migration & Automated Verification Complete");
      setTransformedRustCode(context.generated_rust_source);
      setMigrationContext(context);
      step.target_pattern = context.generated_rust_source;
      saveTransformedCode(projectId, step.id, context.generated_rust_source);
      updateBlueprintStep(projectId, step.id, { target_pattern: context.generated_rust_source }).catch(() => {});
    } catch (err) {
      setTransformError(err instanceof Error ? err.message : "Unified migration pipeline failed");
    } finally {
      if (timerRef.current) clearInterval(timerRef.current);
      setIsTransforming(false);
    }
  };

  const handleRetryVerificationOnly = async () => {
    setIsVerifyingOnly(true);
    setTransformError(null);
    if (!hasJavaSource) {
      setTransformError(`No Java source code available for '${step.file_or_module}'.`);
      setIsTransforming(false);
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }

    try {
      const context = await retryVerification(projectId, { fileName: step.file_or_module });
      setMigrationContext(context);
    } catch (err) {
      setTransformError(err instanceof Error ? err.message : "Verification retry failed");
    } finally {
      setIsVerifyingOnly(false);
    }
  };

  const prereqSteps = step.depends_on.map((depId) => {
    const found = allSteps.find((s) => s.id === depId);
    return {
      id: depId,
      file: found?.file_or_module || depId,
      status: found?.status || "pending",
    };
  });

  const displayRustCode =
    transformedRustCode ||
    (step.target_pattern &&
    !step.target_pattern.includes("ModuleHandler") &&
    !step.target_pattern.includes("Click 'Transform Step'")
      ? step.target_pattern
      : null);

  const renderCodeLines = (code: string) => {
    const lines = code.split("\n");
    return (
      <div className="flex font-mono text-[11px] leading-relaxed">
        <div className="select-none pr-3 text-right text-zinc-600 dark:text-zinc-500 border-r border-zinc-800/80 mr-3 shrink-0">
          {lines.map((_, i) => (
            <div key={i} className="h-5">
              {i + 1}
            </div>
          ))}
        </div>
        <div className="overflow-x-auto whitespace-pre flex-1 text-zinc-200">
          {lines.map((line, i) => (
            <div key={i} className="h-5">
              {line || "\u00A0"}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid={`step-card-${step.id}`}
      className={`rounded-lg border transition-all overflow-hidden font-mono ${
        step.status === "approved"
          ? "bg-zinc-50 dark:bg-zinc-900/60 border-slate-300 dark:border-slate-700 shadow-sm"
          : step.status === "rejected"
          ? "bg-red-50/30 dark:bg-red-950/20 border-red-300 dark:border-red-800"
          : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700"
      }`}
    >
      {/* Header Bar */}
      <div
        onClick={handleCardClick}
        className="p-4 flex items-center justify-between cursor-pointer select-none"
      >
        <div className="flex items-center space-x-3 min-w-0 flex-1">
          <button
            type="button"
            className="p-1 rounded text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            aria-label="Toggle step details"
          >
            {isExpanded ? (
              <ChevronDown className="w-4 h-4 text-slate-900 dark:text-slate-100" />
            ) : (
              <ChevronRight className="w-4 h-4 text-zinc-400" />
            )}
          </button>

          <span className="text-xs text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-bold shrink-0">
            {step.id}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                {step.file_or_module}
              </span>
              <Badge variant={step.risk_level} />
              {isViewed ? (
                <span className="text-[10px] text-zinc-400 bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.2 rounded border border-zinc-200 dark:border-zinc-700 shrink-0">
                  REVIEWED
                </span>
              ) : (
                <span className="text-[10px] text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 shrink-0">
                  NEW
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5 font-sans">
              {step.what_changes}
            </p>
          </div>
        </div>

        {/* Actions & Status */}
        <div
          className="flex items-center space-x-3 ml-4 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <Badge variant={step.status} />

          <div className="flex items-center space-x-1">
            <button
              type="button"
              onClick={() => onOpenEditModal(step)}
              className="p-1.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-700"
              title="Edit step"
              data-testid={`edit-btn-${step.id}`}
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onOpenRejectModal(step.id, step.file_or_module)}
              disabled={step.status === "rejected"}
              className={`p-1.5 rounded border ${
                step.status === "rejected"
                  ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 border-zinc-200 dark:border-zinc-700 cursor-not-allowed"
                  : "bg-zinc-100 dark:bg-zinc-800 hover:bg-red-500/10 text-red-600 dark:text-red-400 border-zinc-200 dark:border-zinc-700"
              }`}
              title="Reject step"
              data-testid={`reject-btn-${step.id}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onApprove(step.id)}
              disabled={step.status === "approved" || !displayRustCode}
              title={!displayRustCode ? "Run transformation before approving" : "Approve step"}
              className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center space-x-1 border transition-colors ${
                step.status === "approved" || !displayRustCode
                  ? "bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700 cursor-not-allowed"
                  : "bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 cursor-pointer"
              }`}
              data-testid={`approve-btn-${step.id}`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>{step.status === "approved" ? "Approved" : "Approve"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Expanded Details */}
      {isExpanded && (
        <div className="px-5 pb-5 pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-4 bg-zinc-50/50 dark:bg-zinc-950/70">
          {/* Controls Bar: Prerequisites & Transform Action */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-zinc-100/70 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800/80">
            <div className="flex items-center space-x-2 text-xs">
              <span className="font-bold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                Prerequisites:
              </span>
              {prereqSteps.length > 0 ? (
                prereqSteps.map((prereq) => (
                  <span
                    key={prereq.id}
                    className="px-2 py-0.5 rounded border text-[11px] bg-zinc-200/60 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700"
                  >
                    requires: {prereq.id} ({prereq.file})
                  </span>
                ))
              ) : (
                <span className="italic text-zinc-500 dark:text-zinc-400 bg-zinc-200/50 dark:bg-zinc-800/50 px-2 py-0.5 rounded text-[11px]">
                  None (Baseline Step)
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => handleRunTransformation(!!displayRustCode)}
                disabled={isTransforming || isVerifyingOnly}
                className={`inline-flex items-center space-x-2 px-3.5 py-1.5 rounded text-xs font-bold transition-all shadow-md ${
                  isTransforming
                    ? "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-wait"
                    : displayRustCode
                    ? "bg-zinc-800 hover:bg-zinc-700 text-slate-200 border border-slate-700 hover:border-slate-500"
                    : "bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 border border-slate-900 dark:border-slate-100"
                }`}
              >
                {isTransforming ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-900 dark:text-slate-100" />
                    <span>Executing Pipeline...</span>
                  </>
                ) : displayRustCode ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                    <span>Re-Run Pipeline</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-black animate-pulse" />
                    <span>Transform & Verify</span>
                  </>
                )}
              </button>

              {displayRustCode && (
                <button
                  onClick={handleRetryVerificationOnly}
                  disabled={isVerifyingOnly || isTransforming}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded text-xs font-bold bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 transition-colors"
                  title="Retry verification agents on stored artifact without regenerating code"
                >
                  {isVerifyingOnly ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-900 dark:text-slate-100" />
                      <span>Re-Verifying...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                      <span>Re-Verify Artifact</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Real-time AI Progress Bar (when transforming) */}
          {isTransforming && (
            <div className="p-3.5 rounded-lg bg-zinc-900/90 border border-slate-200 dark:border-slate-800 space-y-2 shadow-inner">
              <div className="flex items-center justify-between text-xs font-mono">
                <div className="flex items-center space-x-2 text-slate-900 dark:text-slate-100 font-semibold">
                  <Cpu className="w-4 h-4 animate-spin text-slate-900 dark:text-slate-100" />
                  <span>{progressStage}</span>
                </div>
                <div className="flex items-center space-x-2 text-zinc-400 text-[11px]">
                  <span>{elapsedTime.toFixed(1)}s</span>
                  <span className="text-slate-900 dark:text-slate-100 font-bold">{Math.round(progress)}%</span>
                </div>
              </div>

              {/* Glowing Progress Bar Track */}
              <div className="h-2 w-full bg-zinc-200 dark:bg-zinc-950 rounded-full overflow-hidden border border-zinc-300 dark:border-zinc-800 p-0.5">
                <div
                  className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Java Source vs Target Code Diff */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left Window: Before Legacy Source */}
            <div className="rounded-lg border border-zinc-800 bg-[#0d1117] overflow-hidden shadow-lg flex flex-col">
              <div className="px-3 py-2 bg-zinc-900/90 border-b border-zinc-800 flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <div className="flex items-center space-x-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500/80 inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-yellow-500/80 inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-green-500/80 inline-block" />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 ml-2">
                    Before: Legacy Source ({step.file_or_module})
                  </span>
                </div>

                <div className="flex items-center space-x-2">
                  <span className="text-[9px] bg-orange-500/20 text-orange-300 border border-orange-500/30 px-1.5 py-0.2 rounded font-bold">
                    JAVA
                  </span>
                  <button
                    onClick={() => handleCopy(rawJavaCode, "java")}
                    className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                    title="Copy Java code"
                  >
                    {copiedJava ? (
                      <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="p-3 overflow-x-auto max-h-72 min-h-48 flex-1 bg-zinc-950/60">
                {renderCodeLines(rawJavaCode)}
              </div>
            </div>

            {/* Right Window: After Migration Target Code */}
            <div
              className={`rounded-lg border overflow-hidden shadow-lg flex flex-col transition-all ${
                displayRustCode
                  ? "border-slate-900 dark:border-slate-100/40 bg-[#0d1117] shadow-xs"
                  : isTransforming
                  ? "border-slate-300 dark:border-slate-700 bg-[#0d1117] animate-pulse"
                  : "border-zinc-800 bg-[#0d1117]"
              }`}
            >
              <div className="px-3 py-2 bg-zinc-900/90 border-b border-zinc-800 flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <div className="flex items-center space-x-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500/80 inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-yellow-500/80 inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-green-500/80 inline-block" />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 ml-2">
                    After: Migration Target Code
                  </span>
                </div>

                <div className="flex items-center space-x-2">
                  {displayRustCode ? (
                    <span className="text-[9px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 py-0.2 rounded font-bold flex items-center gap-1">
                      <Check className="w-2.5 h-2.5" />
                      RUST AXUM
                    </span>
                  ) : (
                    <span className="text-[9px] bg-zinc-800 text-zinc-400 border border-zinc-700 px-1.5 py-0.2 rounded font-mono">
                      NVIDIA NIM
                    </span>
                  )}
                  {displayRustCode && (
                    <button
                      onClick={() => handleCopy(displayRustCode, "rust")}
                      className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                      title="Copy Rust code"
                    >
                      {copiedRust ? (
                        <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3 overflow-x-auto max-h-72 min-h-48 flex-1 bg-zinc-950/60 flex flex-col justify-center">
                {isTransforming ? (
                  <div className="space-y-2 py-4 px-2">
                    <div className="flex items-center space-x-2 text-slate-900 dark:text-slate-100 text-xs font-mono mb-3">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Synthesizing idiomatic Rust with NVIDIA NIM...</span>
                    </div>
                    <div className="h-3.5 bg-zinc-800/80 rounded w-3/4 animate-pulse" />
                    <div className="h-3.5 bg-zinc-800/50 rounded w-1/2 animate-pulse" />
                    <div className="h-3.5 bg-zinc-800/70 rounded w-5/6 animate-pulse" />
                    <div className="h-3.5 bg-zinc-800/40 rounded w-2/3 animate-pulse" />
                    <div className="h-3.5 bg-zinc-800/60 rounded w-4/5 animate-pulse" />
                  </div>
                ) : displayRustCode ? (
                  renderCodeLines(displayRustCode)
                ) : transformError ? (
                  <div className="p-3 bg-red-500/10 border border-red-500/30 rounded text-xs text-red-400 font-mono">
                    <span className="font-bold block mb-1">Transformation Error:</span>
                    <span>{transformError}</span>
                  </div>
                ) : (
                  <div className="text-center py-6 px-4 space-y-3">
                    <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 flex items-center justify-center mx-auto text-slate-900 dark:text-slate-100">
                      <Code2 className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-zinc-200">
                        Target Code Not Yet Generated
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-1 max-w-sm mx-auto font-sans">
                        Execute the centralized migration pipeline to generate Rust Axum code and run 5 automated verification agents.
                      </p>
                    </div>
                    <button
                      onClick={() => handleRunTransformation(false)}
                      className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-black" />
                      <span>Run Unified Migration</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* DOWNSTREAM AUTOMATED VERIFICATION RESULTS */}
          {migrationContext && migrationContext.verification_results && (
            <div className="space-y-3 p-4 rounded-lg bg-zinc-100/90 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 font-mono">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center space-x-2">
                  <Activity className="w-4 h-4 text-slate-900 dark:text-slate-100" />
                  <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    Automated Verification Pipeline
                  </span>
                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400 bg-zinc-200 dark:bg-zinc-800 px-2 py-0.5 rounded">
                    Artifact: {migrationContext.migration_id.slice(0, 16)}...
                  </span>
                </div>
                <div className="flex items-center space-x-3 text-xs">
                  <span className="text-zinc-600 dark:text-zinc-400 text-[11px]">
                    Readiness Score:
                  </span>
                  <span className="px-2 py-0.5 rounded font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    {migrationContext.readiness_score} / 100
                  </span>
                </div>
              </div>

              {/* 5 Verification Validator Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
                {/* 1. Syntax & Compilation */}
                {(() => {
                  const res = migrationContext.verification_results.syntax_compilation;
                  const isPassed = res?.status === "passed";
                  const isWarn = res?.status === "warning";
                  return (
                    <div
                      onClick={() => setExpandedAgent(expandedAgent === "syntax_compilation" ? null : "syntax_compilation")}
                      className={`p-2.5 rounded border cursor-pointer transition-all ${
                        expandedAgent === "syntax_compilation"
                          ? "ring-1 ring-indigo-500 bg-indigo-500/5"
                          : "bg-white dark:bg-zinc-950/70 hover:border-zinc-400 dark:hover:border-zinc-700"
                      } ${
                        isPassed
                          ? "border-emerald-500/30"
                          : isWarn
                          ? "border-slate-200 dark:border-slate-800"
                          : "border-red-500/40"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200">
                          {res?.metrics?.rust_compiler_verified ? "Compilation" : "Static Pre-Check"}
                        </span>
                        {isPassed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        ) : isWarn ? (
                          <TriangleAlert className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400 space-y-0.5 font-sans">
                        <div>
                          {res?.metrics?.rust_compiler_verified
                            ? "Rustc: Verified"
                            : res?.metrics?.static_syntax_ok ?? res?.metrics?.compilable
                            ? "Static Syntax: OK"
                            : "Static Syntax: Failed"}
                        </div>
                        <div>Errors: {res?.metrics?.syntax_errors ?? 0}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* 2. Semantic Equivalence */}
                {(() => {
                  const res = migrationContext.verification_results.semantic_equivalence;
                  const isPassed = res?.status === "passed";
                  const isWarn = res?.status === "warning";
                  return (
                    <div
                      onClick={() => setExpandedAgent(expandedAgent === "semantic_equivalence" ? null : "semantic_equivalence")}
                      className={`p-2.5 rounded border cursor-pointer transition-all ${
                        expandedAgent === "semantic_equivalence"
                          ? "ring-1 ring-indigo-500 bg-indigo-500/5"
                          : "bg-white dark:bg-zinc-950/70 hover:border-zinc-400 dark:hover:border-zinc-700"
                      } ${
                        isPassed
                          ? "border-emerald-500/30"
                          : isWarn
                          ? "border-slate-200 dark:border-slate-800"
                          : "border-red-500/40"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200">
                          Semantic Parity
                        </span>
                        {isPassed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        ) : isWarn ? (
                          <TriangleAlert className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400 space-y-0.5 font-sans">
                        <div>Score: {res?.metrics?.semantic_parity_score ?? 100}%</div>
                        <div>Placeholders: {res?.metrics?.placeholder_methods_detected ?? 0}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* 3. Architecture & Framework */}
                {(() => {
                  const res = migrationContext.verification_results.architecture_framework;
                  const isPassed = res?.status === "passed";
                  const isWarn = res?.status === "warning";
                  return (
                    <div
                      onClick={() => setExpandedAgent(expandedAgent === "architecture_framework" ? null : "architecture_framework")}
                      className={`p-2.5 rounded border cursor-pointer transition-all ${
                        expandedAgent === "architecture_framework"
                          ? "ring-1 ring-indigo-500 bg-indigo-500/5"
                          : "bg-white dark:bg-zinc-950/70 hover:border-zinc-400 dark:hover:border-zinc-700"
                      } ${
                        isPassed
                          ? "border-emerald-500/30"
                          : isWarn
                          ? "border-slate-200 dark:border-slate-800"
                          : "border-red-500/40"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200">
                          Architecture
                        </span>
                        {isPassed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        ) : isWarn ? (
                          <TriangleAlert className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400 space-y-0.5 font-sans">
                        <div>Routes: {res?.metrics?.routes_detected ?? 0}</div>
                        <div>Serde DTOs: {res?.metrics?.serde_models_count ?? 0}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* 4. Security */}
                {(() => {
                  const res = migrationContext.verification_results.security;
                  const isPassed = res?.status === "passed";
                  const isWarn = res?.status === "warning";
                  return (
                    <div
                      onClick={() => setExpandedAgent(expandedAgent === "security" ? null : "security")}
                      className={`p-2.5 rounded border cursor-pointer transition-all ${
                        expandedAgent === "security"
                          ? "ring-1 ring-indigo-500 bg-indigo-500/5"
                          : "bg-white dark:bg-zinc-950/70 hover:border-zinc-400 dark:hover:border-zinc-700"
                      } ${
                        isPassed
                          ? "border-emerald-500/30"
                          : isWarn
                          ? "border-slate-200 dark:border-slate-800"
                          : "border-red-500/40"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200">
                          Security
                        </span>
                        {isPassed ? (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        ) : isWarn ? (
                          <ShieldAlert className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 text-red-500" />
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400 space-y-0.5 font-sans">
                        <div>Unsafe blocks: {res?.metrics?.unsafe_blocks_count ?? 0}</div>
                        <div>SQLi risks: {res?.metrics?.sql_injection_risks ?? 0}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* 5. Migration Completeness */}
                {(() => {
                  const res = migrationContext.verification_results.migration_completeness;
                  const isPassed = res?.status === "passed";
                  const isWarn = res?.status === "warning";
                  return (
                    <div
                      onClick={() => setExpandedAgent(expandedAgent === "migration_completeness" ? null : "migration_completeness")}
                      className={`p-2.5 rounded border cursor-pointer transition-all ${
                        expandedAgent === "migration_completeness"
                          ? "ring-1 ring-indigo-500 bg-indigo-500/5"
                          : "bg-white dark:bg-zinc-950/70 hover:border-zinc-400 dark:hover:border-zinc-700"
                      } ${
                        isPassed
                          ? "border-emerald-500/30"
                          : isWarn
                          ? "border-slate-200 dark:border-slate-800"
                          : "border-red-500/40"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200">
                          Completeness
                        </span>
                        {isPassed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        ) : isWarn ? (
                          <TriangleAlert className="w-3.5 h-3.5 text-slate-900 dark:text-slate-100" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400 space-y-0.5 font-sans">
                        <div>Parity: {res?.metrics?.completeness_percentage ?? 100}%</div>
                        <div>TODOs: {res?.metrics?.todo_count ?? 0}</div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Expandable Issue Details Panel */}
              {expandedAgent && (
                <div className="mt-3 p-3 bg-white dark:bg-zinc-950 rounded border border-zinc-200 dark:border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between text-xs pb-1.5 border-b border-zinc-200 dark:border-zinc-800">
                    <span className="font-bold text-zinc-900 dark:text-zinc-100 uppercase text-[10px] tracking-wide">
                      Issues: {expandedAgent.replace(/_/g, " ")}
                    </span>
                    <button
                      onClick={() => setExpandedAgent(null)}
                      className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 text-xs"
                    >
                      Close
                    </button>
                  </div>

                  {(() => {
                    const agentRes = expandedAgent ? migrationContext.verification_results[expandedAgent] : null;
                    const issuesList: VerificationIssue[] = agentRes?.issues || [];
                    if (issuesList.length === 0) {
                      return (
                        <div className="text-center py-2 text-xs text-emerald-600 dark:text-emerald-400 font-sans">
                          ✓ No issues detected for this agent.
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-2">
                        {issuesList.map((issue: VerificationIssue, idx: number) => (
                          <div
                            key={idx}
                            className={`p-2.5 rounded text-xs border ${
                              issue.severity === "critical"
                                ? "bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300"
                                : issue.severity === "warning"
                                ? "bg-slate-100 dark:bg-slate-800/60 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                                : "bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-300"
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-bold uppercase text-[10px] px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10">
                                {issue.severity}
                              </span>
                              <span className="text-[10px] opacity-80">
                                {issue.file}{issue.line ? `:${issue.line}` : ""}
                              </span>
                            </div>
                            <p className="font-semibold text-[11px] mb-0.5">{issue.description}</p>
                            <p className="text-[10px] opacity-90 font-sans">
                              <strong>Recommendation:</strong> {issue.recommendation}
                            </p>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Score Breakdown Explanations */}
              {migrationContext.readiness_breakdown?.details?.length > 0 && (
                <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 text-[10px] text-zinc-500 dark:text-zinc-400 space-y-1 font-sans">
                  <span className="font-bold text-zinc-700 dark:text-zinc-300 block font-mono">
                    Consensus Deductions & Evidence:
                  </span>
                  {migrationContext.readiness_breakdown.details.map((detail, idx) => (
                    <div key={idx} className="flex items-start gap-1">
                      <span className="text-slate-900 dark:text-slate-100 font-bold">•</span>
                      <span>{detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {transformError && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded text-xs text-red-400 font-mono flex items-start gap-2">
              <TriangleAlert className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
              <div>
                <span className="font-bold block mb-0.5">Transformation Error Details:</span>
                <span>{transformError}</span>
              </div>
            </div>
          )}

          {step.status === "rejected" && step.rejection_reason && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded text-xs text-red-400">
              <div className="flex items-center space-x-1.5 font-bold">
                <TriangleAlert className="w-4 h-4 shrink-0 text-red-500" />
                <span>Rejection Reason:</span>
              </div>
              <p className="font-mono mt-1 text-[11px]">{step.rejection_reason}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

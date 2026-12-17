import React, { useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RefreshCcw,
  CircleCheckBig,
  HelpCircle,
  BarChart3,
  Layers,
  Scale,
  MoveRight,
  ShieldCheck,
  ShieldAlert,
  Check,
  RotateCcw,
  FlaskConical,
  GitBranch,
} from "lucide-react";
import {
  getReadinessScore,
  getConsensusResult,
  getProjectDetails,
  toggleConsensusConflict,
  advanceConsensusIteration,
} from "../api/client";
import { getMigrationContext } from "../api/orchestrator";
import { Card } from "../components/common/Card";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { ErrorState } from "../components/common/ErrorState";
import { useUiStore } from "../store/useUiStore";

const DIMENSION_METADATA: Record<
  string,
  { label: string; weight: number; description: string }
> = {
  architecture_understanding: {
    label: "Architecture Understanding",
    weight: 20,
    description: "Accuracy of static codebase AST & package topology scan",
  },
  migration_feasibility: {
    label: "Migration Feasibility",
    weight: 20,
    description: "Blueprint approval coverage, transpiler health & Cargo verification",
  },
  dependency_resolution: {
    label: "Dependency Resolution",
    weight: 15,
    description: "Compatibility of target Cargo crate & JDK replacements",
  },
  api_compatibility: {
    label: "API Surface Compatibility",
    weight: 15,
    description: "Downstream client & caller contract preservation",
  },
  breaking_change_risk: {
    label: "Breaking Change Risk",
    weight: 15,
    description: "Inverted scale (higher score = lower operational risk)",
  },
  configuration_completeness: {
    label: "Configuration Completeness",
    weight: 10,
    description: "Build manifest, properties & environment parameterization",
  },
  rollback_availability: {
    label: "Rollback Availability",
    weight: 5,
    description: "Reversibility of isolated crate output & DB transitions",
  },
};

export const ReadinessPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addNotification } = useUiStore();

  const { data: _projectDetails } = useQuery({
    queryKey: ["project-details", id],
    queryFn: () => getProjectDetails(id || ""),
    enabled: !!id,
  });

  const {
    data: scoreData,
    isLoading: isLoadingScore,
    isError: isErrorScore,
    error: errorScore,
    refetch: refetchScore,
  } = useQuery({
    queryKey: ["readiness-score", id],
    queryFn: () => getReadinessScore(id || ""),
    enabled: !!id,
  });

  const {
    data: consensusData,
    isLoading: isLoadingConsensus,
    isError: isErrorConsensus,
    error: errorConsensus,
    refetch: refetchConsensus,
  } = useQuery({
    queryKey: ["consensus-result", id],
    queryFn: () => getConsensusResult(id || ""),
    enabled: !!id,
  });

  useEffect(() => {
    const errObj = errorScore || errorConsensus;
    if ((isErrorScore || isErrorConsensus) && errObj && (errObj as any).status === 404) {
      navigate("/404", { replace: true });
    }
  }, [isErrorScore, isErrorConsensus, errorScore, errorConsensus, navigate]);

  const refreshEngine = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["readiness-score", id] }),
      queryClient.invalidateQueries({ queryKey: ["consensus-result", id] }),
    ]);
  };

  const handleToggleConflict = async (topic: string, nextResolved: boolean) => {
    if (!id) return;
    toggleConsensusConflict(id, topic, nextResolved);
    await refreshEngine();
    addNotification(
      nextResolved ? `Conflict marked resolved: ${topic}` : `Conflict reopened: ${topic}`,
      nextResolved ? "success" : "info"
    );
  };

  const handleRunConsensusIteration = async () => {
    if (!id) return;
    const state = advanceConsensusIteration(id);
    await refreshEngine();
    addNotification(`Consensus iteration #${state.iteration} reconciled against latest evidence.`, "success");
  };

  if (isLoadingScore || isLoadingConsensus)
    return (
      <LoadingSkeleton
        phase="Readiness & Multi-Agent Consensus"
        description="Aggregating dimension scores, weightings, and gate validation criteria across Core and Impact agents."
      />
    );

  if (isErrorScore || isErrorConsensus) {
    return (
      <ErrorState
        title="Failed to load Readiness Metrics"
        message={
          (errorScore instanceof Error ? errorScore.message : "") ||
          (errorConsensus instanceof Error ? errorConsensus.message : "")
        }
        onRetry={() => {
          refetchScore();
          refetchConsensus();
        }}
      />
    );
  }

  if (!scoreData || !consensusData) return null;

  const resolvedCount = consensusData.conflicts.filter((c) => c.resolved).length;
  const totalConflicts = consensusData.conflicts.length;
  const gateStatus =
    scoreData.gate_status ||
    (scoreData.overall >= 80 && !consensusData.should_iterate_again
      ? "ready"
      : scoreData.overall < 60
      ? "blocked"
      : "conditional");

  const gateMeta =
    gateStatus === "ready"
      ? {
          label: "READY TO SHIP",
          badgeClass:
            "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
          Icon: ShieldCheck,
        }
      : gateStatus === "blocked"
      ? {
          label: "BLOCKED",
          badgeClass:
            "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
          Icon: ShieldAlert,
        }
      : {
          label: "CONDITIONAL GATE",
          badgeClass:
            "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
          Icon: ShieldAlert,
        };
  const GateIcon = gateMeta.Icon;

  return (
    <div className="space-y-6 font-mono">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-zinc-200 dark:border-zinc-800">
        <div>
          <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 flex items-center space-x-2">
            <span>Readiness Score & Consensus Engine</span>
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 font-sans">
            Reconciles Core Analysis, Impact Analysis, Blueprint approvals, and live Cargo verification into a 7-dimension release gate.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded px-3.5 py-2 text-right">
            <span className="text-[10px] uppercase text-zinc-400 block">Consensus</span>
            <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              {Math.round(consensusData.unified_confidence * 100)}% · Iter #{consensusData.iteration}
            </span>
          </div>

          <div className="flex items-center space-x-3 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded px-4 py-2">
            <div className="text-right">
              <span className="text-[10px] uppercase text-zinc-400 block">Overall Score</span>
              <span className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                {scoreData.overall} / 100
              </span>
            </div>
            <div className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-bold text-slate-900 dark:text-slate-100 text-sm tabular-nums">
              {scoreData.overall}%
            </div>
          </div>
        </div>
      </div>

      {/* Release Gate & Interactive Consensus Control Bar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-zinc-900 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <span
              className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md border text-[11px] font-bold shrink-0 ${gateMeta.badgeClass}`}
            >
              <GateIcon className="w-3.5 h-3.5" />
              <span>{gateMeta.label}</span>
            </span>
            <p className="text-xs text-slate-700 dark:text-slate-300 font-sans">
              {consensusData.summary ||
                `${resolvedCount} of ${totalConflicts} consensus conflict(s) resolved at ${Math.round(
                  consensusData.unified_confidence * 100
                )}% confidence.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRunConsensusIteration}
              className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
            >
              <RefreshCcw className="w-3.5 h-3.5" />
              <span>Re-run Consensus Pass</span>
            </button>
          </div>
        </div>

        {/* Evidence Tags */}
        {consensusData.evidence_tags && consensusData.evidence_tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {consensusData.evidence_tags.map((tag, idx) => (
              <span
                key={idx}
                className="text-[10.5px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* Active Release Blockers with Quick Links */}
        {scoreData.blockers && scoreData.blockers.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Active Gate Checklist ({scoreData.blockers.length} item(s) remaining)
            </div>
            <div className="space-y-1.5 font-sans text-xs">
              {scoreData.blockers.map((blocker, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-slate-700 dark:text-slate-300">
                  <div className="flex items-start gap-2">
                    <span className="text-indigo-600 dark:text-indigo-400 font-bold">•</span>
                    <span>{blocker}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => navigate(`/projects/${id}/blueprint`)}
                className="inline-flex items-center space-x-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <GitBranch className="w-3 h-3" />
                <span>Open Blueprint</span>
              </button>
              <button
                type="button"
                onClick={() => navigate(`/projects/${id}/testing`)}
                className="inline-flex items-center space-x-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FlaskConical className="w-3 h-3" />
                <span>Open Rust Testing</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Downstream Automated Verification Pipeline Card (if unified migration has executed) */}
      {(() => {
        const migCtx = id ? getMigrationContext(id) : null;
        if (!migCtx || !migCtx.verification_results) return null;
        const res = migCtx.verification_results;

        return (
          <Card
            title={
              <div className="flex items-center space-x-2">
                <BarChart3 className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300" />
                <span>Automated Verification Pipeline Evidence</span>
              </div>
            }
            subtitle={`Downstream agent validation for generated Rust artifact (ID: ${migCtx.migration_id.slice(0, 16)}...)`}
          >
            <div className="space-y-4 font-mono">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="p-3 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400 uppercase font-bold">
                    {res.syntax_compilation?.metrics?.rust_compiler_verified ? "1. Compilation" : "1. Static Pre-Check"}
                  </div>
                  <div className="text-sm font-bold mt-1 text-zinc-900 dark:text-zinc-100 uppercase">
                    {res.syntax_compilation?.status || "PENDING"}
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-1 font-sans">
                    {res.syntax_compilation?.metrics?.rust_compiler_verified
                      ? "Rustc: Verified"
                      : res.syntax_compilation?.metrics?.static_syntax_ok ?? res.syntax_compilation?.metrics?.compilable
                      ? "Static Syntax: OK (Uncompiled)"
                      : "Static Syntax: Failed"}
                  </div>
                </div>

                <div className="p-3 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400 uppercase font-bold">2. Semantic Logic</div>
                  <div className="text-sm font-bold mt-1 text-zinc-900 dark:text-zinc-100 uppercase">
                    {res.semantic_equivalence?.status || "PENDING"}
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-1 font-sans">
                    Parity: {res.semantic_equivalence?.metrics?.semantic_parity_score ?? 0}%
                  </div>
                </div>

                <div className="p-3 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400 uppercase font-bold">3. Architecture</div>
                  <div className="text-sm font-bold mt-1 text-zinc-900 dark:text-zinc-100 uppercase">
                    {res.architecture_framework?.status || "PENDING"}
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-1 font-sans">
                    Routes: {res.architecture_framework?.metrics?.routes_detected ?? 0}
                  </div>
                </div>

                <div className="p-3 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400 uppercase font-bold">4. Security</div>
                  <div className="text-sm font-bold mt-1 text-zinc-900 dark:text-zinc-100 uppercase">
                    {res.security?.status || "PENDING"}
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-1 font-sans">
                    Unsafe: {res.security?.metrics?.unsafe_blocks_count ?? 0}
                  </div>
                </div>

                <div className="p-3 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <div className="text-[10px] text-zinc-400 uppercase font-bold">5. Completeness</div>
                  <div className="text-sm font-bold mt-1 text-zinc-900 dark:text-zinc-100 uppercase">
                    {res.migration_completeness?.status || "PENDING"}
                  </div>
                  <div className="text-[10px] text-zinc-500 mt-1 font-sans">
                    Coverage: {res.migration_completeness?.metrics?.completeness_percentage ?? 0}%
                  </div>
                </div>
              </div>

              {migCtx.readiness_breakdown?.details?.length > 0 && (
                <div className="p-3 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-1 font-sans">
                  <span className="font-bold text-zinc-800 dark:text-zinc-200 font-mono block">
                    Verification Deductions & Findings:
                  </span>
                  {migCtx.readiness_breakdown.details.map((detail, idx) => (
                    <div key={idx} className="flex items-start gap-1.5 text-zinc-600 dark:text-zinc-300">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">•</span>
                      <span>{detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        );
      })()}

      {/* 7 Weighted Dimensions */}
      <Card
        title={
          <div className="flex items-center space-x-2">
            <BarChart3 className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300" />
            <span>Weighted Score Breakdown (7 Dimensions)</span>
          </div>
        }
        subtitle="Individual metric performance and exact scoring evidence across 7 architectural dimensions"
      >
        <div className="space-y-3 font-mono">
          {Object.entries(scoreData.breakdown).map(([key, val]) => {
            const meta = DIMENSION_METADATA[key] || {
              label: key,
              weight: 0,
              description: "",
            };
            const note = scoreData.dimension_notes?.[key];
            const barColor =
              val >= 80
                ? "bg-emerald-600 dark:bg-emerald-500"
                : val >= 60
                ? "bg-indigo-600 dark:bg-indigo-500"
                : "bg-rose-600 dark:bg-rose-500";

            return (
              <div key={key} className="space-y-1.5 p-3 bg-zinc-50 dark:bg-zinc-950 rounded border border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center space-x-2">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">{meta.label}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                      Weight: {meta.weight}%
                    </span>
                  </div>
                  <span className="font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{val} / 100</span>
                </div>

                <div className="w-full bg-zinc-200 dark:bg-zinc-800 h-2 rounded overflow-hidden">
                  <div
                    className={`h-full ${barColor} rounded transition-all duration-300`}
                    style={{ width: `${val}%` }}
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[10.5px] font-sans">
                  <span className="text-zinc-500 dark:text-zinc-400">{meta.description}</span>
                  {note && (
                    <span className="font-mono text-slate-600 dark:text-slate-300">{note}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Agent Conflict Resolution List */}
      <Card
        title={
          <div className="flex items-center space-x-2">
            <Scale className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300" />
            <span>Agent Position Conflicts ({resolvedCount}/{totalConflicts} Resolved)</span>
          </div>
        }
        subtitle="Inspect Core vs Impact positions, review mitigation strategies, or mark conflicts resolved after verification"
      >
        <div className="space-y-3 font-mono">
          {consensusData.conflicts.length > 0 ? (
            consensusData.conflicts.map((conflict, idx) => {
              const sevClass =
                conflict.severity === "high"
                  ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800"
                  : conflict.severity === "medium"
                  ? "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
                  : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";

              return (
                <div
                  key={idx}
                  className="p-4 rounded border bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 flex items-center space-x-1.5">
                      <HelpCircle className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 shrink-0" />
                      <span>{conflict.topic}</span>
                    </h4>
                    <div className="flex items-center gap-2 shrink-0">
                      {conflict.severity && (
                        <span className={`text-[10px] px-2 py-0.5 rounded font-bold border uppercase ${sevClass}`}>
                          {conflict.severity} risk
                        </span>
                      )}
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded font-bold border ${
                          conflict.resolved
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                            : "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800"
                        }`}
                      >
                        {conflict.resolved
                          ? conflict.auto_mitigated
                            ? "AUTO-MITIGATED"
                            : "RESOLVED"
                          : "UNRESOLVED CONFLICT"}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-2.5 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded space-y-1">
                      <div className="text-[10px] uppercase font-bold text-zinc-400 flex items-center space-x-1">
                        <Layers className="w-3 h-3" />
                        <span>Core Agent Position</span>
                      </div>
                      <p className="text-zinc-700 dark:text-zinc-300 font-sans leading-relaxed">{conflict.core_position}</p>
                    </div>

                    <div className="p-2.5 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded space-y-1">
                      <div className="text-[10px] uppercase font-bold text-zinc-400 flex items-center space-x-1">
                        <Scale className="w-3 h-3" />
                        <span>Impact Agent Position</span>
                      </div>
                      <p className="text-zinc-700 dark:text-zinc-300 font-sans leading-relaxed">{conflict.impact_position}</p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 font-sans">
                      <strong className="font-mono text-slate-800 dark:text-slate-200">Mitigation: </strong>
                      {conflict.resolution_strategy || "Validate target module behavior and test coverage before cutover."}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleToggleConflict(conflict.topic, !conflict.resolved)}
                      className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors shrink-0 cursor-pointer ${
                        conflict.resolved
                          ? "bg-white dark:bg-zinc-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          : "bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 border-transparent"
                      }`}
                    >
                      {conflict.resolved ? (
                        <>
                          <RotateCcw className="w-3 h-3" />
                          <span>Reopen</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Approve Mitigation & Resolve</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-4 text-center text-zinc-400 text-xs bg-zinc-50 dark:bg-zinc-950 rounded border border-zinc-200 dark:border-zinc-800">
              <CircleCheckBig className="w-6 h-6 text-emerald-500 mx-auto mb-1" />
              <span>Full consensus achieved on iteration #{consensusData.iteration}. Zero conflicts detected.</span>
            </div>
          )}
        </div>
      </Card>

      <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800 flex justify-between items-center font-mono">
        <span className="text-[10px] text-slate-500">Step 4 of 5: Readiness & Consensus Gate</span>
        <button
          onClick={() => navigate(`/projects/${id}/report`)}
          className="inline-flex items-center space-x-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 rounded-lg font-semibold text-xs transition-colors cursor-pointer"
        >
          <span>Proceed to Report & Export</span>
          <MoveRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

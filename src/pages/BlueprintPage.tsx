import React, { useState, useMemo, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { GitPullRequest, CircleCheckBig, Expand, Shrink, AlertCircle, MoveRight, Sparkles } from "lucide-react";
import {
  getBlueprint,
  regenerateBlueprintWithNvidiaAI,
  approveBlueprintStep,
  rejectBlueprintStep,
  updateBlueprintStep,
  approveAllBlueprintSteps,
  getTransformedCode,
  getProjectSourceCode,
  saveTransformedCode,
} from "../api/client";
import { executeUnifiedMigration } from "../api/orchestrator";
import { useAuthStore } from "../store/useAuthStore";
import type { BlueprintStep } from "../types/contracts";
import { Card } from "../components/common/Card";
import { StepCard } from "../components/blueprint/StepCard";
import { StepRejectModal } from "../components/blueprint/StepRejectModal";
import { StepEditModal } from "../components/blueprint/StepEditModal";
import { ConfirmBulkApproveModal } from "../components/blueprint/ConfirmBulkApproveModal";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { ErrorState } from "../components/common/ErrorState";
import { useUiStore } from "../store/useUiStore";

export const BlueprintPage: React.FC = () => {
  const { isDevMode } = useAuthStore();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const {
    expandedSteps,
    toggleStepExpanded,
    expandAllSteps,
    collapseAllSteps,
  } = useUiStore();

  const [rejectModalStepId, setRejectModalStepId] = useState<string | null>(null);
  const [rejectModalFile, setRejectModalFile] = useState<string>("");
  const [editingStep, setEditingStep] = useState<BlueprintStep | null>(null);
  const [isConfirmBulkOpen, setIsConfirmBulkOpen] = useState(false);

  const {
    data: blueprint,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["blueprint", id],
    queryFn: () => getBlueprint(id || ""),
    enabled: !!id,
  });

  useEffect(() => {
    if (isError && error && (error as any).status === 404) {
      navigate("/404", { replace: true });
    }
  }, [isError, error, navigate]);

  const regenerateMutation = useMutation({
    mutationFn: () => regenerateBlueprintWithNvidiaAI(id || ""),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["blueprint", id] }),
  });

  const transformAllMutation = useMutation({
    mutationFn: async () => {
      const projectId = id || "";
      const srcMap = getProjectSourceCode(projectId);
      const srcEntries = Object.entries(srcMap);

      for (const step of sortedSteps) {
        let stepJava = srcMap[step.file_or_module];
        if (!stepJava && srcEntries.length > 0) {
          const match = srcEntries.find(
            ([k]) =>
              k.toLowerCase().includes(step.file_or_module.toLowerCase()) ||
              step.file_or_module.toLowerCase().includes(k.toLowerCase())
          );
          stepJava = match ? match[1] : srcEntries.map(([, v]) => v).join("\n\n");
        }
        if (!stepJava || !stepJava.trim()) {
          throw new Error(`No Java source code available for step '${step.file_or_module}'.`);
        }

        const context = await executeUnifiedMigration(projectId, stepJava, {
          fileName: step.file_or_module,
          forceRegenerate: true,
        });
        if (context.generated_rust_source) {
          saveTransformedCode(projectId, step.id, context.generated_rust_source);
          await updateBlueprintStep(projectId, step.id, {
            target_pattern: context.generated_rust_source,
          }).catch(() => {});
        }
      }
    },
    onSuccess: () => {
      expandAllSteps(sortedSteps.map((s) => s.id));
      queryClient.invalidateQueries({ queryKey: ["blueprint", id] });
      queryClient.invalidateQueries({ queryKey: ["readiness-score", id] });
      queryClient.invalidateQueries({ queryKey: ["consensus-result", id] });
      useUiStore.getState().addNotification("All steps transformed & verified", "success");
    },
    onError: (err) => {
      useUiStore.getState().addNotification(
        err instanceof Error ? err.message : "Bulk transformation failed",
        "warning"
      );
    },
  });

  const approveMutation = useMutation({
    mutationFn: (stepId: string) => approveBlueprintStep(id || "", stepId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blueprint", id] });
      queryClient.invalidateQueries({ queryKey: ["readiness-score", id] });
      queryClient.invalidateQueries({ queryKey: ["consensus-result", id] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ stepId, reason }: { stepId: string; reason: string }) =>
      rejectBlueprintStep(id || "", stepId, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blueprint", id] });
      queryClient.invalidateQueries({ queryKey: ["readiness-score", id] });
      queryClient.invalidateQueries({ queryKey: ["consensus-result", id] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setRejectModalStepId(null);
    },
  });

  const editMutation = useMutation({
    mutationFn: ({
      stepId,
      patch,
    }: {
      stepId: string;
      patch: { what_changes: string; target_pattern: string };
    }) => updateBlueprintStep(id || "", stepId, patch),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blueprint", id] });
      setEditingStep(null);
    },
  });

  const bulkApproveMutation = useMutation({
    mutationFn: async () => {
      return approveAllBlueprintSteps(id || "");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blueprint", id] });
      queryClient.invalidateQueries({ queryKey: ["readiness-score", id] });
      queryClient.invalidateQueries({ queryKey: ["consensus-result", id] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setIsConfirmBulkOpen(false);
      navigate(`/projects/${id}/readiness`);
    },
  });

  const sortedSteps = useMemo(() => {
    if (!blueprint?.steps) return [];
    const steps = [...blueprint.steps];
    return steps.sort((a, b) => {
      if (a.depends_on.includes(b.id)) return 1;
      if (b.depends_on.includes(a.id)) return -1;
      return a.depends_on.length - b.depends_on.length;
    });
  }, [blueprint]);

  if (isLoading)
    return (
      <LoadingSkeleton
        phase="Migration Blueprint Synthesis"
        description="Synthesizing multi-step migration blueprint, dependency orderings, and code transformation targets."
      />
    );
  if (isError) {
    return (
      <ErrorState
        title="Failed to load Blueprint"
        message={error instanceof Error ? error.message : "Error fetching blueprint steps"}
        onRetry={refetch}
      />
    );
  }
  if (!blueprint) return null;

  const approvedCount = sortedSteps.filter((s) => s.status === "approved").length;
  const rejectedCount = sortedSteps.filter((s) => s.status === "rejected").length;
  const pendingCount = sortedSteps.filter((s) => s.status === "pending").length;

  const uniqueFilesCount = new Set(sortedSteps.map((s) => s.file_or_module)).size;

  const handleApproveAllClick = () => {
    const allTransformed = sortedSteps.every(
      (s) =>
        Boolean(getTransformedCode(id || "", s.id)) ||
        (Boolean(s.target_pattern) &&
          !s.target_pattern.includes("ModuleHandler") &&
          !s.target_pattern.includes("Click 'Transform Step'"))
    );
    if (!allTransformed) {
      useUiStore.getState().addNotification("Run Transform All before approving all steps.", "warning");
      return;
    }
    setIsConfirmBulkOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Regeneration active loading banner */}
      {regenerateMutation.isPending && (
        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3 shadow-lg">
          <div className="flex items-center justify-between text-xs font-mono">
            <div className="flex items-center space-x-2 text-slate-900 dark:text-slate-100 font-bold">
              <Sparkles className="w-4 h-4 animate-spin text-slate-900 dark:text-slate-100" />
              <span>Generating Fresh AI Blueprint with NVIDIA NIM...</span>
            </div>
            <span className="text-[11px] text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
              SYNTHESIZING
            </span>
          </div>
          <div className="h-1.5 w-full bg-zinc-200 dark:bg-zinc-950 rounded-full overflow-hidden border border-zinc-300 dark:border-zinc-800">
            <div className="h-full bg-slate-900 dark:bg-slate-100" />
          </div>
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Blueprint Review
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Review and approve individual transformation steps.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDevMode && (
            <button
              onClick={() => regenerateMutation.mutate()}
              disabled={regenerateMutation.isPending}
              className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-semibold text-xs rounded-lg flex items-center space-x-1.5 disabled:opacity-50 cursor-pointer"
            >
              <span>
                {regenerateMutation.isPending
                  ? "Generating..."
                  : "Regenerate Blueprint"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => transformAllMutation.mutate()}
            disabled={transformAllMutation.isPending || sortedSteps.length === 0}
            className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <span>{transformAllMutation.isPending ? "Transforming..." : "Transform All"}</span>
          </button>

          <button
            onClick={handleApproveAllClick}
            disabled={sortedSteps.length === 0}
            className={`inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              sortedSteps.length > 0
                ? "bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 cursor-pointer"
                : "bg-slate-100 dark:bg-slate-800 text-slate-400 border border-slate-200 dark:border-slate-700 cursor-not-allowed"
            }`}
            data-testid="approve-all-btn"
          >
            <span>Approve All</span>
          </button>
        </div>
      </div>

      {/* Metrics Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 font-mono text-xs">
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-3 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-zinc-400 uppercase block">Total Steps</span>
            <span className="text-lg font-bold text-zinc-900 dark:text-zinc-100">{sortedSteps.length}</span>
          </div>
          <GitPullRequest className="w-5 h-5 text-zinc-400" />
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-3 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-zinc-400 uppercase block">Approved</span>
            <span className="text-lg font-bold text-zinc-900 dark:text-zinc-100">{approvedCount}</span>
          </div>
          <CircleCheckBig className="w-5 h-5 text-zinc-400" />
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-3 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-zinc-400 uppercase block">Rejected</span>
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">{rejectedCount}</span>
          </div>
          <AlertCircle className="w-5 h-5 text-slate-900 dark:text-slate-100" />
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-3 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-zinc-400 uppercase block">Pending</span>
            <span className="text-lg font-bold text-zinc-900 dark:text-zinc-100">{pendingCount}</span>
          </div>
          <div className="text-xs font-bold px-2 py-0.5 bg-zinc-100 dark:bg-zinc-800 rounded border border-zinc-200 dark:border-zinc-700">
            {Math.round((approvedCount / (sortedSteps.length || 1)) * 100)}%
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded p-3 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-zinc-400 uppercase block">Approval Rate</span>
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {sortedSteps.length > 0 ? Math.round((approvedCount / sortedSteps.length) * 100) : 0}%
            </span>
          </div>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 tabular-nums">
            {approvedCount}/{sortedSteps.length}
          </span>
        </div>
      </div>

      {/* Blueprint Steps */}
      <Card
        title={
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center space-x-2">
              <GitPullRequest className="w-3.5 h-3.5 text-zinc-700 dark:text-zinc-300" />
              <span>Transformation Steps</span>
            </div>
            <div className="flex items-center space-x-2 text-xs font-mono">
              <button
                onClick={() => expandAllSteps(sortedSteps.map((s) => s.id))}
                className="px-2 py-0.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 rounded border border-zinc-200 dark:border-zinc-700 flex items-center space-x-1"
              >
                <Expand className="w-3 h-3" />
                <span>Expand All</span>
              </button>
              <button
                onClick={collapseAllSteps}
                className="px-2 py-0.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 rounded border border-zinc-200 dark:border-zinc-700 flex items-center space-x-1"
              >
                <Shrink className="w-3 h-3" />
                <span>Collapse All</span>
              </button>
            </div>
          </div>
        }
        subtitle="Ordered topographically: prerequisite dependencies are listed before downstream modules"
      >
        <div className="space-y-3">
          {sortedSteps.map((step) => (
            <StepCard
              key={step.id}
              step={step}
              projectId={id || ""}
              isExpanded={expandedSteps.includes(step.id)}
              onToggleExpand={() => toggleStepExpanded(step.id)}
              onApprove={(stepId) => approveMutation.mutate(stepId)}
              onOpenRejectModal={(stepId, file) => {
                setRejectModalStepId(stepId);
                setRejectModalFile(file);
              }}
              onOpenEditModal={(st) => setEditingStep(st)}
              allSteps={sortedSteps}
            />
          ))}
        </div>
      </Card>

      <div className="pt-6 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center font-mono">
        <span className="text-xs text-slate-500">Step 3 of 5: Blueprint & Transform</span>
        <button
          onClick={() => navigate(`/projects/${id}/readiness`)}
          className="inline-flex items-center space-x-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
        >
          <span>Proceed to Readiness</span>
          <MoveRight className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>
      </div>

      <StepRejectModal
        isOpen={!!rejectModalStepId}
        stepId={rejectModalStepId}
        stepFile={rejectModalFile}
        onClose={() => setRejectModalStepId(null)}
        onConfirmReject={(stepId, reason) => rejectMutation.mutate({ stepId, reason })}
        isSubmitting={rejectMutation.isPending}
      />

      <StepEditModal
        isOpen={!!editingStep}
        step={editingStep}
        onClose={() => setEditingStep(null)}
        onSaveEdit={(stepId, patch) => editMutation.mutate({ stepId, patch })}
        isSubmitting={editMutation.isPending}
      />

      <ConfirmBulkApproveModal
        isOpen={isConfirmBulkOpen}
        stepCount={sortedSteps.length}
        fileCount={uniqueFilesCount}
        onClose={() => setIsConfirmBulkOpen(false)}
        onConfirm={() => bulkApproveMutation.mutate()}
        isSubmitting={bulkApproveMutation.isPending}
      />
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  FileCheck2,
  Clock,
  UserCheck,
  Code,
  FileTerminal,
  Package,
  Layers,
  CloudDownload,
  FolderOutput,
  Printer,
  MoveRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Undo,
  LayoutList,
  ArrowUpRight,
  FileJson,
  FileCode2,
} from "lucide-react";
import { toast } from "sonner";
import { getMigrationReport } from "../api/report";
import { getProjectDetails, getStoredCargoResultSummary } from "../api/client";
import {
  buildRustCrateZipPayload,
  downloadCombinedRustProject,
  downloadCargoToml,
  downloadRustCrateZip,
} from "../utils/exportRustCode";
import { getDesktopBridge } from "../lib/desktop";
import { exportPdfReport } from "../utils/exportPdfReport";
import { getMigrationContext } from "../api/orchestrator";
import { useAuthStore } from "../store/useAuthStore";
import { DiffViewer } from "../components/report/DiffViewer";
import { ValidationBadge } from "../components/report/ValidationBadge";
import { RollbackSection } from "../components/report/RollbackSection";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { ErrorState } from "../components/common/ErrorState";

type ReportTab = "overview" | "diffs" | "rollback";

export const ReportPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<ReportTab>("overview");
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [moduleFilter, setModuleFilter] = useState<string>("");
  const [stackAllDiffs, setStackAllDiffs] = useState<boolean>(false);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const [isSavingCrate, setIsSavingCrate] = useState<boolean>(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const desktopBridge = getDesktopBridge();

  const { data: projectDetails } = useQuery({
    queryKey: ["project-details", id],
    queryFn: () => getProjectDetails(id || ""),
    enabled: !!id,
  });

  const {
    data: report,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["migration-report", id],
    queryFn: () => getMigrationReport(id || ""),
    enabled: !!id,
  });

  useEffect(() => {
    if (isError && error && (error as any).status === 404) {
      navigate("/404", { replace: true });
    }
  }, [isError, error, navigate]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    if (exportMenuOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [exportMenuOpen]);

  const entries = useMemo(() => report?.entries ?? [], [report?.entries]);
  const filteredIndices = useMemo(() => {
    const q = moduleFilter.trim().toLowerCase();
    return entries
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => !q || entry.unit.toLowerCase().includes(q));
  }, [entries, moduleFilter]);

  const safeSelectedIdx =
    selectedIdx >= 0 && selectedIdx < entries.length ? selectedIdx : 0;

  if (isLoading)
    return (
      <LoadingSkeleton
        phase="Migration Report & Diff Generation"
        description="Assembling synthesized Rust crate artifacts, Cargo.toml manifests, and rollback runbook."
      />
    );

  if (isError) {
    return (
      <ErrorState
        title="Failed to load Migration Report"
        message={error instanceof Error ? error.message : "Error fetching report"}
        onRetry={refetch}
      />
    );
  }
  if (!report) return null;

  const projectName = projectDetails?.name || id || "Migrated Service";
  const totalUnits = entries.length;
  const dependencyRisks = report.impact_audit?.dependency_risks || [];
  const apiSurface = report.impact_audit?.api_surface || [];
  const configImpacts = report.impact_audit?.config_impacts || [];
  const totalTestsRun = entries.reduce((acc, e) => acc + (e.validation?.tests_run || 0), 0);
  const totalTestsPassed = entries.reduce((acc, e) => acc + (e.validation?.tests_passed || 0), 0);
  const steps = report.blueprint?.steps || [];
  const approvedSteps = steps.filter((s) => s.status === "approved").length;
  const manualInterventions = steps.filter((s) => s.status === "rejected");

  const hasAxumTarget = entries.some((e) => /\baxum::|Router::new\b/.test(e.rust_code || e.diff || ""));
  const cargoSummary = id ? getStoredCargoResultSummary(id) : { hasRun: false, testsPassed: 0, testsTotal: 0 };

  const handleJumpToDiff = (idx: number) => {
    setSelectedIdx(idx);
    setStackAllDiffs(false);
    setActiveTab("diffs");
  };

  const handleExportPdf = () => {
    const migCtx = id ? getMigrationContext(id) : null;
    let cargoResult: any = undefined;
    if (id && typeof sessionStorage !== "undefined") {
      try {
        const rawCargo = sessionStorage.getItem(`ema_cargo_result_${id}`);
        if (rawCargo) cargoResult = JSON.parse(rawCargo);
      } catch {}
    }
    const { username, role } = useAuthStore.getState();
    const reviewerLabel = username ? `${username} (${role})` : "Workspace Reviewer";
    exportPdfReport(projectName, report, steps, reviewerLabel, {
      readinessScore: migCtx?.readiness_score ?? projectDetails?.readiness_score,
      verificationResults: migCtx?.verification_results as any,
      cargoResult,
    });
  };

  const handleExportJson = () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(report, null, 2));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `migration-report-${id}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleSaveCrateToFolder = async () => {
    if (!desktopBridge?.exportRustProject) return;
    setIsSavingCrate(true);
    try {
      const payload = buildRustCrateZipPayload(id || "migrated_service", projectName, steps);
      const res = await desktopBridge.exportRustProject({
        projectName,
        files: payload.files,
      });
      if (res.canceled) return;
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(`Saved ${res.writtenFiles?.length || 0} crate files to ${res.outputPath}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save Rust crate");
    } finally {
      setIsSavingCrate(false);
    }
  };

  const currentEntry = entries[safeSelectedIdx];

  return (
    <div className="space-y-5 font-sans">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Migration Report &amp; Export
            </h1>
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              {hasAxumTarget ? "Rust (Axum)" : "Rust Crate"}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {projectName} · {totalUnits} migrated module(s), verification ledger, side-by-side diffs &amp; rollback runbook.
          </p>
        </div>

        {/* Clean Action Bar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {desktopBridge?.exportRustProject && (
            <button
              type="button"
              onClick={handleSaveCrateToFolder}
              disabled={isSavingCrate}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg text-xs transition-colors flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
            >
              <FolderOutput className="w-3.5 h-3.5" />
              <span>{isSavingCrate ? "Saving..." : "Save Crate to Folder"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadRustCrateZip(id || "migrated_service", projectName, steps)}
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-semibold rounded-lg text-xs transition-colors flex items-center space-x-1.5 cursor-pointer"
          >
            <CloudDownload className="w-3.5 h-3.5" />
            <span>Download Crate (.zip)</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="px-3 py-2 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold rounded-lg text-xs transition-colors flex items-center space-x-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>

          {/* Grouped Secondary Exports */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportMenuOpen((prev) => !prev)}
              aria-expanded={exportMenuOpen}
              className="px-3 py-2 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold rounded-lg text-xs transition-colors flex items-center space-x-1 cursor-pointer"
            >
              <span>More Formats</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1 z-30 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    downloadCombinedRustProject(id || "migrated_service", projectName, steps);
                  }}
                  className="w-full px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center space-x-2 cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>Single Combined File (.rs)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    downloadCargoToml(projectName, [], id);
                  }}
                  className="w-full px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center space-x-2 cursor-pointer"
                >
                  <Package className="w-3.5 h-3.5 text-slate-500" />
                  <span>Cargo Manifest (Cargo.toml)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleExportJson();
                  }}
                  className="w-full px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center space-x-2 cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5 text-slate-500" />
                  <span>Raw Report (.json)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Compact 4-Metric KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono">
        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg px-3.5 py-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Modules Migrated</div>
          <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">{totalUnits}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">Deterministic + verified units</div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg px-3.5 py-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Blueprint Governance</div>
          <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {approvedSteps} / {steps.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
            {manualInterventions.length > 0 ? `${manualInterventions.length} rejected step(s)` : "Zero rejections"}
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg px-3.5 py-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Verification Checks</div>
          <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {cargoSummary.hasRun
              ? cargoSummary.success
                ? `${cargoSummary.testsPassed || "Pass"} Cargo OK`
                : "Cargo Fail"
              : `${totalTestsPassed} / ${totalTestsRun}`}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
            {cargoSummary.hasRun ? "Live Rust compiler verified" : "Static verification assertions"}
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg px-3.5 py-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Surface &amp; Risks</div>
          <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {apiSurface.length} APIs · {dependencyRisks.length} Deps
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
            {configImpacts.length} config mapping(s)
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center space-x-1 font-mono text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={`px-3.5 py-2 border-b-2 font-semibold transition-colors flex items-center space-x-1.5 cursor-pointer ${
              activeTab === "overview"
                ? "border-slate-900 dark:border-slate-100 text-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            }`}
          >
            <LayoutList className="w-3.5 h-3.5" />
            <span>Overview</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("diffs")}
            className={`px-3.5 py-2 border-b-2 font-semibold transition-colors flex items-center space-x-1.5 cursor-pointer ${
              activeTab === "diffs"
                ? "border-slate-900 dark:border-slate-100 text-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            }`}
          >
            <Code className="w-3.5 h-3.5" />
            <span>Code Diffs ({totalUnits})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("rollback")}
            className={`px-3.5 py-2 border-b-2 font-semibold transition-colors flex items-center space-x-1.5 cursor-pointer ${
              activeTab === "rollback"
                ? "border-slate-900 dark:border-slate-100 text-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            }`}
          >
            <Undo className="w-3.5 h-3.5" />
            <span>Rollback Plan</span>
          </button>
        </div>

        {activeTab === "diffs" && totalUnits > 1 && (
          <button
            type="button"
            onClick={() => setStackAllDiffs((prev) => !prev)}
            className="text-[11px] font-mono text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 px-2 py-1 rounded cursor-pointer"
          >
            {stackAllDiffs ? "Switch to File Explorer" : "Expand All Stacked"}
          </button>
        )}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Module Verification Inventory Table */}
          <div className="lg:col-span-7 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center space-x-2 text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                <FileTerminal className="w-3.5 h-3.5 text-slate-500" />
                <span>Transformed Module Inventory ({totalUnits})</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("diffs")}
                className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 hover:underline flex items-center space-x-1 cursor-pointer"
              >
                <span>Open Diff Explorer</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 max-h-[420px] overflow-y-auto">
              {entries.map((entry, idx) => {
                const passed = entry.validation?.build_status === "pass";
                return (
                  <div
                    key={idx}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-zinc-800/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center space-x-2">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            passed ? "bg-emerald-500" : "bg-rose-500"
                          }`}
                        />
                        <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {entry.unit}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 pl-3.5 truncate">
                        {entry.validation?.coverage_note || "Static build check passed"}
                      </p>
                    </div>

                    <div className="flex items-center space-x-3 shrink-0">
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {entry.validation?.tests_passed ?? 0}/{entry.validation?.tests_run ?? 0} checks
                      </span>
                      <button
                        type="button"
                        onClick={() => handleJumpToDiff(idx)}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 text-[10.5px] font-mono text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Diff →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Structured Dependency, API & Config Ledger */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center space-x-2 text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                <span>API Surface &amp; Dependencies</span>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <div className="text-[10px] font-mono uppercase text-slate-400 mb-1">
                    API Contracts ({apiSurface.length})
                  </div>
                  {apiSurface.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 font-mono max-h-28 overflow-y-auto">
                      {apiSurface.slice(0, 6).map((a, i) => (
                        <li key={i} className="truncate flex items-center justify-between gap-2">
                          <span className="truncate">{a.endpoint_or_interface}</span>
                          <span className="text-[9.5px] uppercase px-1.5 py-0.2 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-400 shrink-0">
                            {a.breaking_change_risk}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-slate-400">No external HTTP endpoints detected.</p>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-zinc-800">
                  <div className="text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Library Transitions ({dependencyRisks.length})
                  </div>
                  {dependencyRisks.length > 0 ? (
                    <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 max-h-24 overflow-y-auto">
                      {dependencyRisks.map((d, i) => (
                        <li key={i} className="truncate">
                          <span className="font-mono font-semibold">{d.library}</span> ({d.current_version} → {d.target_version})
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-slate-400">No high-risk external library upgrades required.</p>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-zinc-800">
                  <div className="text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Config &amp; Review Exceptions
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    {configImpacts.map((c) => `${c.component || c.file || "Config"}`).join(", ") || "Standard environment defaults"}
                    {manualInterventions.length > 0
                      ? ` · ${manualInterventions.length} rejected blueprint step(s)`
                      : " · Clean review"}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CODE DIFFS (MASTER-DETAIL EXPLORER OR STACKED) */}
      {activeTab === "diffs" && (
        <>
          {stackAllDiffs ? (
            <div className="space-y-4">
              {entries.map((entry, idx) => (
                <div
                  key={idx}
                  className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-zinc-800 text-xs font-mono">
                    <div className="flex items-center space-x-2">
                      <FileCheck2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-bold text-slate-900 dark:text-slate-100">{entry.unit}</span>
                    </div>
                    <div className="flex items-center space-x-3 text-slate-500 text-[11px]">
                      <span>Approved: {entry.approved_by}</span>
                      <span>{new Date(entry.approved_at).toLocaleDateString()}</span>
                    </div>
                  </div>
                  <ValidationBadge validation={entry.validation} />
                  <DiffViewer
                    diff={entry.diff}
                    javaCode={entry.java_code}
                    rustCode={entry.rust_code}
                    unitName={entry.unit}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Sidebar Module Navigator */}
              <div className="lg:col-span-3 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="p-2.5 border-b border-slate-200 dark:border-zinc-800">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={moduleFilter}
                      onChange={(e) => setModuleFilter(e.target.value)}
                      placeholder="Filter modules..."
                      aria-label="Filter report modules"
                      className="w-full pl-8 pr-2.5 py-1 text-xs font-mono bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/70">
                  {filteredIndices.map(({ entry, idx }) => {
                    const isSelected = idx === safeSelectedIdx;
                    const passed = entry.validation?.build_status === "pass";
                    const baseName = entry.unit.split("/").pop() || entry.unit;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setSelectedIdx(idx)}
                        className={`w-full px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? "bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200"
                            : "hover:bg-slate-50 dark:hover:bg-zinc-800/40 text-slate-700 dark:text-slate-300"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center space-x-1.5">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                passed ? "bg-emerald-500" : "bg-rose-500"
                              }`}
                            />
                            <span className="text-[11px] font-mono font-semibold truncate">{baseName}</span>
                          </div>
                          {entry.unit.includes("/") && (
                            <div className="text-[9.5px] font-mono text-slate-400 truncate pl-3">{entry.unit}</div>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                          {entry.rust_code ? `${entry.rust_code.split("\n").length}L` : ""}
                        </span>
                      </button>
                    );
                  })}
                  {filteredIndices.length === 0 && (
                    <div className="p-4 text-center text-xs text-slate-400 font-mono">No matching modules.</div>
                  )}
                </div>
              </div>

              {/* Right Focused Diff Workspace */}
              <div className="lg:col-span-9 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl p-4 space-y-3 min-w-0">
                {currentEntry ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-zinc-800 text-xs font-mono">
                      <div className="flex items-center space-x-2 min-w-0">
                        <FileCheck2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                          {currentEntry.unit}
                        </span>
                      </div>

                      <div className="flex items-center space-x-3 text-[11px] text-slate-500 shrink-0">
                        <span className="hidden sm:inline-flex items-center space-x-1">
                          <UserCheck className="w-3 h-3 text-slate-400" />
                          <span>{currentEntry.approved_by}</span>
                        </span>
                        <span className="hidden sm:inline-flex items-center space-x-1 text-slate-400">
                          <Clock className="w-3 h-3" />
                          <span>{new Date(currentEntry.approved_at).toLocaleDateString()}</span>
                        </span>

                        {totalUnits > 1 && (
                          <div className="flex items-center space-x-1">
                            <button
                              type="button"
                              aria-label="Previous module"
                              disabled={safeSelectedIdx === 0}
                              onClick={() => setSelectedIdx((prev) => Math.max(0, prev - 1))}
                              className="p-1 rounded border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-[10.5px] px-1 tabular-nums">
                              {safeSelectedIdx + 1} / {totalUnits}
                            </span>
                            <button
                              type="button"
                              aria-label="Next module"
                              disabled={safeSelectedIdx >= totalUnits - 1}
                              onClick={() => setSelectedIdx((prev) => Math.min(totalUnits - 1, prev + 1))}
                              className="p-1 rounded border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <ValidationBadge validation={currentEntry.validation} />

                    <DiffViewer
                      diff={currentEntry.diff}
                      javaCode={currentEntry.java_code}
                      rustCode={currentEntry.rust_code}
                      unitName={currentEntry.unit}
                    />
                  </>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-400 font-mono">
                    No migrated units available to inspect.
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 3: ROLLBACK PLAN */}
      {activeTab === "rollback" && <RollbackSection rollbackPlan={report.rollback_plan} />}

      <div className="pt-5 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center font-mono">
        <span className="text-xs text-slate-500">Step 5 of 6: Report &amp; Export</span>
        <button
          type="button"
          onClick={() => navigate(`/projects/${id}/testing`)}
          className="inline-flex items-center space-x-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
        >
          <span>Proceed to Rust Testing</span>
          <MoveRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

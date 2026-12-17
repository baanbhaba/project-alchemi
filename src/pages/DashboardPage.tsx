import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Plus, GitFork, Clock, FolderGit, FolderOpen, ServerCog, Code, Trash2, Archive, Loader2 } from "lucide-react";
import { getProjects, createProject, deleteProject, getStoragePersistenceMode } from "../api/client";
import { getDesktopBridge } from "../lib/desktop";
import { Badge } from "../components/common/Badge";
import { Modal } from "../components/common/Modal";
import { LoadingSkeleton } from "../components/common/LoadingSkeleton";
import { ErrorState } from "../components/common/ErrorState";
import { FileTreeView } from "../components/common/FileTreeView";
import { extractZip, type ZipExtractionResult } from "../lib/zipExtractor";
import type { ProjectSummary } from "../types/contracts";

export const DashboardPage: React.FC = () => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [javaCodeInput, setJavaCodeInput] = useState("");
  const [zipResult, setZipResult] = useState<ZipExtractionResult | null>(null);
  const [selectedZipFile, setSelectedZipFile] = useState<string | null>(null);
  const [isExtractingZip, setIsExtractingZip] = useState(false);
  const [isOpeningFolder, setIsOpeningFolder] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<ProjectSummary | null>(null);
  const desktopBridge = getDesktopBridge();

  const handleOpenLocalFolder = async () => {
    if (!desktopBridge?.openJavaFolder) return;
    setIsOpeningFolder(true);
    try {
      const res = await desktopBridge.openJavaFolder();
      if (res.canceled || !res.files) return;
      if (!res.javaFileCount) {
        toast.error("No .java files found in the selected directory.");
        return;
      }
      createMutation.mutate({
        name: res.folderName || "Local Java Repository",
        repo_url: `file://${res.folderPath || res.folderName || "local"}`,
        javaCode: res.combinedJavaCode || undefined,
        files: res.files,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to open local folder");
    } finally {
      setIsOpeningFolder(false);
    }
  };

  const queryClient = useQueryClient();

  const {
    data: projects,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
  });

  const createMutation = useMutation({
    mutationFn: createProject,
    onSuccess: (newProject) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setIsModalOpen(false);
      setNameInput("");
      setJavaCodeInput("");
      setZipResult(null);
      setSelectedZipFile(null);
      toast.success("Project created successfully");
      if (newProject?.id) {
        sessionStorage.setItem("ema_selected_project_id", newProject.id);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to create project");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteProject,
    onMutate: async (deletedId: string) => {
      await queryClient.cancelQueries({ queryKey: ["projects"] });
      const previousProjects = queryClient.getQueryData<ProjectSummary[]>(["projects"]);
      if (previousProjects) {
        queryClient.setQueryData<ProjectSummary[]>(
          ["projects"],
          previousProjects.filter((p) => p.id !== deletedId)
        );
      }
      return { previousProjects };
    },
    onError: (err, _deletedId, context) => {
      if (context?.previousProjects) {
        queryClient.setQueryData(["projects"], context.previousProjects);
      }
      toast.error(err instanceof Error ? err.message : "Failed to remove project");
    },
    onSuccess: () => {
      toast.success("Project removed successfully");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setProjectToDelete(null);
    },
  });

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) {
      toast.error("Project name is required");
      return;
    }
    const slug = nameInput.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
    const sourceUri = zipResult ? `zip://${slug}.zip` : `local://${slug}`;
    const code = zipResult?.combinedJavaCode || javaCodeInput.trim();
    createMutation.mutate({
      name: nameInput,
      repo_url: sourceUri,
      javaCode: code || undefined,
      files: zipResult?.files,
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.name.endsWith(".zip")) {
      setIsExtractingZip(true);
      try {
        const result = await extractZip(file);
        setZipResult(result);
        setJavaCodeInput(result.combinedJavaCode);
        if (!nameInput) {
          const baseName = file.name.replace(/\.zip$/i, "");
          setNameInput(baseName.charAt(0).toUpperCase() + baseName.slice(1));
        }
        const firstJava = Object.keys(result.files).find((p) => p.endsWith(".java"));
        if (firstJava) {
          setSelectedZipFile(firstJava);
        }
        toast.success(`Extracted ${result.javaFileCount} Java files from ZIP`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to extract ZIP");
      } finally {
        setIsExtractingZip(false);
      }
    } else {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const content = ev.target?.result as string;
        setJavaCodeInput(content);
        if (!nameInput) {
          const baseName = file.name.replace(/\.[^/.]+$/, "");
          setNameInput(baseName.charAt(0).toUpperCase() + baseName.slice(1));
        }
        toast.success("Source code loaded");
      };
      reader.readAsText(file);
    }
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");

  const filteredProjects = (projects || []).filter((p) => {
    const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.id.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStage = stageFilter === "all" || p.stage === stageFilter;
    return matchesSearch && matchesStage;
  });

  const totalCount = projects?.length || 0;
  const completedCount = projects?.filter((p) => p.stage === "done").length || 0;
  const activeCount = totalCount - completedCount;

  return (
    <div className="space-y-6 font-sans">
      {/* Clean Corporate Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Migration Projects
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Manage Java-to-Rust migration workspaces, review transformation diffs, and export verified Rust code.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {desktopBridge?.openJavaFolder && (
            <button
              id="dashboard-open-local-folder"
              type="button"
              onClick={handleOpenLocalFolder}
              disabled={isOpeningFolder || createMutation.isPending}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4" />
              <span>{isOpeningFolder ? "Scanning Folder..." : "Open Local Folder"}</span>
            </button>
          )}
          <button
            id="dashboard-new-project"
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors shrink-0 cursor-pointer"
            aria-label="Upload a new Java project for migration analysis"
          >
            <Plus className="w-4 h-4" />
            <span>New Project</span>
          </button>
        </div>
      </div>

      {/* Compact KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Projects</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{totalCount}</div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Migrations</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{activeCount}</div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Completed</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{completedCount}</div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Engine &amp; Storage</div>
          <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
            {(typeof localStorage !== "undefined" ? localStorage.getItem("alchemi_local_mode") !== "false" : true)
              ? "Local AST"
              : "Remote AI"}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {getStoragePersistenceMode() === "db" ? "Synced to Backend DB" : "Local Workspace Storage (Offline)"}
          </div>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      {!isLoading && !isError && projects && projects.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 max-w-md">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-slate-400 dark:focus:border-slate-600"
            />
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-300 focus:outline-none focus:border-slate-400 dark:focus:border-slate-600"
            >
              <option value="all">All Stages</option>
              <option value="blueprint">Blueprint</option>
              <option value="core_audit">Core Audit</option>
              <option value="impact_audit">Impact Audit</option>
              <option value="readiness">Readiness</option>
              <option value="report">Report</option>
            </select>
          </div>
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                viewMode === "grid"
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                viewMode === "table"
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              Table
            </button>
          </div>
        </div>
      )}

      {isLoading && (
        <LoadingSkeleton
          rows={3}
          phase="Project Ingestion & Telemetry"
          description="Scanning Neon PostgreSQL repository records, AST uploads, and transformation readiness."
        />
      )}

      {isError && (
        <ErrorState
          title="Failed to load projects"
          message={error instanceof Error ? error.message : "Unknown error"}
          onRetry={refetch}
        />
      )}

      {!isLoading && !isError && projects && projects.length === 0 && (
        <div className="text-center py-16 flex flex-col items-center justify-center border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-8 rounded-xl animate-fade-in">
          <div className="w-14 h-14 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 flex items-center justify-center mb-4 mx-auto rounded-lg">
            <FolderGit className="w-7 h-7 text-slate-900 dark:text-slate-100" />
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-1">No Projects Found</h3>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 max-w-sm mx-auto mb-5 font-medium">
            Upload a Java file or ZIP archive to start a migration project.
          </p>
          <button
            id="dashboard-empty-new-project"
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors mx-auto cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Upload Project</span>
          </button>
        </div>
      )}

      {!isLoading && !isError && projects && projects.length > 0 && viewMode === "table" && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 font-semibold">
                <th className="py-2.5 px-4">Project</th>
                <th className="py-2.5 px-4">Stage</th>
                <th className="py-2.5 px-4">Files</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredProjects.map((project) => (
                <tr key={project.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                    <Link to={`/projects/${project.id}/blueprint`} className="hover:underline">
                      {project.name}
                    </Link>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium uppercase text-[10px]">
                      {project.stage.replace("_", " ")}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-500 dark:text-slate-400 tabular-nums">
                    {project.java_from} → {project.java_to}
                  </td>
                  <td className="py-3 px-4 text-right space-x-3">
                    <Link
                      to={`/projects/${project.id}/blueprint`}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:underline"
                    >
                      Open
                    </Link>
                    <button
                      type="button"
                      onClick={() => setProjectToDelete(project)}
                      className="text-rose-600 hover:text-rose-700 font-medium cursor-pointer"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!isLoading && !isError && projects && projects.length > 0 && viewMode === "grid" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProjects.map((project) => (
            <div key={project.id}>
              <div
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col justify-between h-full"
              >

              <div className="space-y-3 relative z-10">
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shadow-xs rounded-lg">
                      <ServerCog className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {project.name}
                      </h3>
                      <div className="flex items-center space-x-1 text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                        <GitFork className="w-3 h-3 text-zinc-400" />
                        <span className="truncate max-w-[150px]">{project.repo_url}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setProjectToDelete(project);
                    }}
                    disabled={deleteMutation.isPending && projectToDelete?.id === project.id}
                    className="p-1.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-rose-600 hover:text-white text-zinc-600 dark:text-zinc-400 border border-slate-200 dark:border-slate-800      transition-all cursor-pointer rounded-md disabled:opacity-50"
                    title="Remove Project"
                    aria-label={`Remove project ${project.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <Badge variant={project.stage} label={project.stage.replace("_", " ")} />
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    {project.java_from} → {project.java_to}
                  </span>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center space-x-1 text-[11px]">
                  <Clock className="w-3 h-3 text-slate-400" />
                  <span>{new Date(project.last_updated).toLocaleDateString()}</span>
                </div>

                <Link
                  to={`/projects/${project.id}/core-audit`}
                  onClick={() => sessionStorage.setItem("ema_selected_project_id", project.id)}
                  className="inline-flex items-center space-x-1 font-semibold text-xs text-slate-900 dark:text-slate-100 hover:underline"
                >
                  <span>Open →</span>
                </Link>
              </div>
            </div>
            </div>
          ))}
        </div>
      )}


      {/* Upload Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Upload Java Code for Migration"
        footer={
          <>
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-project-form"
              disabled={createMutation.isPending}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer rounded-lg"
            >
              {createMutation.isPending ? "Importing..." : "Create Project"}
            </button>
          </>
        }
      >
        <form id="create-project-form" onSubmit={handleCreate} className="space-y-4 text-xs font-sans">
          <div>
            <label className="block font-semibold text-xs text-slate-700 dark:text-slate-300 mb-1.5">
              Project Name
            </label>
            <input
              type="text"
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. PaymentService"
              className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-semibold text-xs text-slate-700 dark:text-slate-300 mb-1.5">
              Source Files (.java or .zip)
            </label>
            <label className="flex flex-col items-center justify-center w-full px-4 py-5 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg bg-slate-50/70 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer">
              <Archive className="w-5 h-5 text-slate-500 dark:text-slate-400 mb-1.5" />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {isExtractingZip ? "Extracting archive..." : "Click to upload a .zip archive or .java file"}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Supports multi-module Maven / Gradle ZIPs and single Java files
              </span>
              <input
                type="file"
                accept=".java,.txt,.xml,.zip"
                onChange={handleFileUpload}
                disabled={isExtractingZip}
                className="hidden"
              />
            </label>
          </div>

          {/* ZIP File Tree Preview */}
          {zipResult && (
            <div className="border border-slate-200 dark:border-slate-800 overflow-hidden rounded-lg">
              <div className="flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-slate-900/60 text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center space-x-1.5 text-xs font-semibold">
                  <Archive className="w-3.5 h-3.5 text-slate-500" />
                  <span>{zipResult.projectType.toUpperCase()}</span>
                  <span className="text-slate-400">·</span>
                  <span>{zipResult.javaFileCount} Java files</span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {Object.keys(zipResult.files).length} total files
                </span>
              </div>
              <div className="h-44 overflow-hidden bg-white dark:bg-slate-950 font-mono">
                <FileTreeView
                  tree={zipResult.tree}
                  files={zipResult.files}
                  selectedPath={selectedZipFile ?? undefined}
                  onSelectFile={(path, content) => {
                    setSelectedZipFile(path);
                    setJavaCodeInput(content);
                  }}
                />
              </div>
            </div>
          )}

          <div>
            <label className="block font-semibold text-xs text-slate-700 dark:text-slate-300 mb-1.5 flex items-center space-x-1.5">
              <Code className="w-3.5 h-3.5 text-slate-500" />
              <span>Source Preview</span>
            </label>
            <textarea
              rows={5}
              value={javaCodeInput}
              onChange={(e) => setJavaCodeInput(e.target.value)}
              placeholder="Paste Java source or upload a file above..."
              className="w-full p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-slate-400 dark:focus:border-slate-600 whitespace-pre rounded-lg"
            />
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!projectToDelete}
        onClose={() => {
          if (!deleteMutation.isPending) {
            setProjectToDelete(null);
          }
        }}
        title="Delete Project"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            Are you sure you want to delete <strong className="text-zinc-950 dark:text-white font-mono">{projectToDelete?.name}</strong>?
          </p>
          <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-lg text-xs text-rose-800 dark:text-rose-300">
            This action cannot be undone. All source code, blueprints, transformations, and audit logs for this project will be permanently erased.
          </div>

          <div className="flex justify-end space-x-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setProjectToDelete(null)}
              disabled={deleteMutation.isPending}
              className="px-4 py-2 border border-slate-200 dark:border-slate-800 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 text-xs font-bold      hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (projectToDelete) {
                  deleteMutation.mutate(projectToDelete.id);
                }
              }}
              disabled={deleteMutation.isPending}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold border border-slate-200 dark:border-slate-800      flex items-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50"
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Deleting...</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Project</span>
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

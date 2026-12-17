import React, { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X, MonitorPlay, Layers, Bolt, BarChart3, GitPullRequest, FileCheck2, FlaskConical, SlidersHorizontal, CircuitBoard, Cable, Sun, Moon, BadgeCheck, LogOut, ChevronDown, FolderGit, CloudDownload, FileTerminal, RefreshCcw, Sparkles, Lock } from "lucide-react";
import { useUiStore } from "../../store/useUiStore";
import { useAuthStore } from "../../store/useAuthStore";
import { getProjects, getBlueprint, getProjectDetails } from "../../api/client";
import { downloadCombinedRustProject, downloadCargoToml, downloadRustCrateZip } from "../../utils/exportRustCode";

export const HamburgerDrawer: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isHamburgerOpen, setHamburgerOpen, isDarkMode, toggleDarkMode } = useUiStore();
  const { logout, username } = useAuthStore();
  const [isExporting, setIsExporting] = useState(false);

  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
  });

  const match = location.pathname.match(/\/projects\/([^/]+)/);
  const activeProjects = projects && projects.length > 0 ? projects : [];
  const savedProjectId = sessionStorage.getItem("ema_selected_project_id");
  const selectedProjectId = (match ? match[1] : savedProjectId) || (activeProjects[0] ? activeProjects[0].id : "proj-payment-gateway");
  const selectedProject = activeProjects.find((p) => p.id === selectedProjectId) || activeProjects[0];

  const { data: _projectDetails } = useQuery({
    queryKey: ["project-details", selectedProjectId],
    queryFn: () => getProjectDetails(selectedProjectId),
    enabled: !!selectedProjectId,
  });

  if (!isHamburgerOpen) return null;

  const handleProjectSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const targetId = e.target.value;
    if (targetId) {
      sessionStorage.setItem("ema_selected_project_id", targetId);
      let subPage = "blueprint";
      if (location.pathname.includes("/core-audit")) subPage = "core-audit";
      else if (location.pathname.includes("/impact-audit")) subPage = "impact-audit";
      else if (location.pathname.includes("/readiness")) subPage = "readiness";
      else if (location.pathname.includes("/blueprint")) subPage = "blueprint";
      else if (location.pathname.includes("/report")) subPage = "report";
      else if (location.pathname.includes("/testing")) subPage = "testing";

      navigate(`/projects/${targetId}/${subPage}`);
      setHamburgerOpen(false);
    }
  };

  const handleDownloadRustCode = async () => {
    setIsExporting(true);
    try {
      const blueprint = await getBlueprint(selectedProjectId);
      await downloadRustCrateZip(
        selectedProjectId,
        selectedProject?.name || selectedProjectId,
        blueprint.steps || []
      );
    } catch {
      try {
        const blueprint = await getBlueprint(selectedProjectId);
        await downloadCombinedRustProject(selectedProjectId, selectedProject?.name || selectedProjectId, blueprint.steps || []);
      } catch {
        console.warn("Failed to download Rust code; fallback export.");
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadCargoToml = () => {
    downloadCargoToml(selectedProject?.name || selectedProjectId, [], selectedProjectId);
  };

  const handleResyncAnalysis = () => {
    queryClient.invalidateQueries({ queryKey: ["blueprint", selectedProjectId] });
    queryClient.invalidateQueries({ queryKey: ["core-audit", selectedProjectId] });
    queryClient.invalidateQueries({ queryKey: ["impact-audit", selectedProjectId] });
    queryClient.invalidateQueries({ queryKey: ["projects"] });
  };


  const isRouteUnlocked = (_label: string): boolean => {
    return true;
  };

  const projectNavItems = [
    { label: "Blueprint Review", path: `/projects/${selectedProjectId}/blueprint`, icon: GitPullRequest },
    { label: "Core Audit", path: `/projects/${selectedProjectId}/core-audit`, icon: Layers },
    { label: "Impact & Blast Radius", path: `/projects/${selectedProjectId}/impact-audit`, icon: Bolt },
    { label: "Readiness & Consensus", path: `/projects/${selectedProjectId}/readiness`, icon: BarChart3 },
    { label: "Migration Report", path: `/projects/${selectedProjectId}/report`, icon: FileCheck2 },
    { label: "Rust Testing", path: `/projects/${selectedProjectId}/testing`, icon: FlaskConical },
  ];

  const primaryNavItems = [
    { label: "Dashboard", path: "/", icon: MonitorPlay },
    { label: "Settings", path: "/settings", icon: SlidersHorizontal },
    { label: "Account", path: "/account", icon: CircuitBoard },
    { label: "Integrations", path: "/integrations", icon: Cable },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end font-sans">
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px] transition-opacity"
        onClick={() => setHamburgerOpen(false)}
      ></div>

      <div className="relative w-full max-w-sm bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col justify-between z-10 p-5 overflow-y-auto transition-colors">
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center space-x-2.5">
              <div className="p-1.5 rounded-lg bg-indigo-600 text-white">
                <img src="/cpu.png" alt="ALCHEMI Logo" className="w-5 h-5 object-cover rounded-xs" />
              </div>
              <span className="font-semibold text-base text-slate-900 dark:text-slate-100 tracking-tight">
                Navigation
              </span>
            </div>

            <button
              onClick={() => setHamburgerOpen(false)}
              className="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors text-slate-600 dark:text-slate-300 cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Theme Switcher */}
          <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
                Theme Mode
              </span>
              <span className="text-slate-700 dark:text-slate-200 text-[10px] font-semibold bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700">
                {isDarkMode ? "DARK" : "LIGHT"}
              </span>
            </div>

            <button
              onClick={toggleDarkMode}
              className="w-full flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <div className="flex items-center space-x-2">
                {isDarkMode ? (
                  <Moon className="w-4 h-4 text-indigo-400" />
                ) : (
                  <Sun className="w-4 h-4 text-indigo-600" />
                )}
                <span>{isDarkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}</span>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold">
                Toggle
              </span>
            </button>
          </div>

          {/* Active Project Selector */}
          <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 uppercase text-[10px] font-semibold tracking-wider flex items-center space-x-1">
                <FolderGit className="w-3.5 h-3.5" />
                <span>Active Project</span>
              </span>
            </div>
            <div className="relative">
              <select
                value={selectedProjectId}
                onChange={handleProjectSelect}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 font-medium focus:outline-none appearance-none cursor-pointer pr-6"
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id} className="bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100">
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-2.5 pointer-events-none" />
            </div>
          </div>

          {/* Streamlined Project Pipeline Menu */}
          <div className="space-y-1">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 uppercase tracking-wider block px-2 mb-1 font-semibold">
              Analysis Pipeline
            </span>
            {projectNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              const unlocked = isRouteUnlocked(item.label);
              const { addNotification } = useUiStore.getState();

              if (!unlocked) {
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() =>
                      addNotification(
                        `Stage Locked: Complete previous pipeline views: 1. Blueprint Review -> 2. Core Audit -> 3. Impact Audit -> 4. Readiness & Consensus -> 5. Migration Report.`,
                        "warning"
                      )
                    }
                    className="w-full flex items-center justify-between px-3 py-2 text-xs text-slate-400 dark:text-slate-500 opacity-60 cursor-not-allowed text-left font-mono border border-dashed border-slate-300 dark:border-slate-700 rounded-lg bg-transparent"
                  >
                    <div className="flex items-center space-x-2.5">
                      <Icon className="w-4 h-4 shrink-0 opacity-40" />
                      <span>{item.label}</span>
                    </div>
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                  </button>
                );
              }

              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setHamburgerOpen(false)}
                  className={`flex items-center space-x-2.5 px-3 py-2 border rounded-lg text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100"
                      : "border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          {/* Sidebar Downloads & Code Utilities */}
          <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 uppercase tracking-wider block px-2 mb-1 font-semibold flex items-center justify-between">
              <span>Exports & Downloads</span>
              <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            </span>

            <button
              type="button"
              onClick={handleDownloadRustCode}
              disabled={isExporting}
              className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <FileTerminal className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <span>Download Rust Crate (.zip)</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadCargoToml}
              className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <CloudDownload className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <span>Download Cargo.toml</span>
            </button>

            <button
              type="button"
              onClick={handleResyncAnalysis}
              className="w-full flex items-center space-x-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
            >
              <RefreshCcw className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
              <span>Re-Sync Analysis</span>
            </button>
          </div>

          {/* Global Enterprise Nav */}
          <div className="space-y-1 pt-3 border-t border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 uppercase tracking-wider block px-2 mb-1 font-semibold">
              System
            </span>
            {primaryNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setHamburgerOpen(false)}
                  className={`flex items-center space-x-2.5 px-3 py-2 border rounded-lg text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100"
                      : "border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>

        {/* User Footer */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
            <div className="flex items-center space-x-3">
              <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-slate-100 flex items-center justify-center font-semibold text-white dark:text-slate-900 text-xs">
                {username ? username.substring(0, 2).toUpperCase() : "AD"}
              </div>
              <div className="flex-1 min-w-0">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 block truncate">
                  {username || "admin"}
                </span>
                <div className="flex items-center space-x-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <BadgeCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                  <span>Engine Active</span>
                </div>
              </div>
            </div>

            <button
              onClick={() => {
                logout();
                setHamburgerOpen(false);
              }}
              className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
              title="Logout"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 text-center font-medium">
            ALCHEMI Pipeline • Java → Rust Transformation Engine
          </p>
        </div>
      </div>
    </div>
  );
};

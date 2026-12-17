import React, { useState, useEffect } from "react";
import { NavLink, useParams, useNavigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MonitorPlay, FileScan, Bolt, SquareCheckBig, GitPullRequestArrow, ScanText, FlaskConical, SlidersHorizontal, CircuitBoard, Cable, FolderGit, ChevronDown, Lock, User, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { getProjects, getProjectDetails } from "../../api/client";
import { useAuthStore } from "../../store/useAuthStore";
import { usePermissions } from "../../lib/usePermissions";

export const Sidebar: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const { username } = useAuthStore();
  const { role } = usePermissions();

  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
  });

  const activeProjects = projects && projects.length > 0 ? projects : [];
  const savedProjectId = sessionStorage.getItem("ema_selected_project_id");
  const selectedProjectId = id || savedProjectId || (activeProjects[0] ? activeProjects[0].id : "");
  const selectedProject = activeProjects.find((p) => p.id === selectedProjectId) || activeProjects[0];

  useEffect(() => {
    if (id) {
      sessionStorage.setItem("ema_selected_project_id", id);
    }
  }, [id]);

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
    }
  };

  const { data: _projectDetails } = useQuery({
    queryKey: ["project-details", selectedProjectId],
    queryFn: () => getProjectDetails(selectedProjectId),
    enabled: !!selectedProjectId,
  });

  const navItems = [
    {
      label: "Core Audit",
      path: selectedProjectId ? `/projects/${selectedProjectId}/core-audit` : "/no-project",
      icon: FileScan,
    },
    {
      label: "Impact Audit",
      path: selectedProjectId ? `/projects/${selectedProjectId}/impact-audit` : "/no-project",
      icon: Bolt,
    },
    {
      label: "Blueprint & Transform",
      path: selectedProjectId ? `/projects/${selectedProjectId}/blueprint` : "/no-project",
      icon: GitPullRequestArrow,
    },
    {
      label: "Readiness",
      path: selectedProjectId ? `/projects/${selectedProjectId}/readiness` : "/no-project",
      icon: SquareCheckBig,
    },
    {
      label: "Report & Export",
      path: selectedProjectId ? `/projects/${selectedProjectId}/report` : "/no-project",
      icon: ScanText,
    },
    {
      label: "Testing",
      path: selectedProjectId ? `/projects/${selectedProjectId}/testing` : "/no-project",
      icon: FlaskConical,
    },
  ];

  const enterpriseItems = [
    { label: "Settings", path: "/settings", icon: SlidersHorizontal },
    { label: "Account", path: "/account", icon: CircuitBoard },
    { label: "Integrations", path: "/integrations", icon: Cable },
    { label: "Privacy & Security", path: "/privacy-security", icon: Lock },
  ];

  return (
    <aside className={`${isCollapsed ? "w-16" : "w-60"} overflow-hidden bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between shrink-0 min-h-[calc(100vh-3.5rem)] font-sans text-xs hidden md:flex transition-all duration-200 text-slate-900 dark:text-slate-50`}>
      <div className="space-y-3">
        {/* Project Selector & Overview Header */}
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className={`flex ${isCollapsed ? "flex-col items-center gap-2" : "items-center justify-between gap-1.5"}`}>
            <NavLink
              to="/"
              title="Dashboard"
              className={({ isActive }) =>
                `${isCollapsed ? "w-full justify-center px-2" : "flex-1 space-x-2 px-3"} flex items-center py-2 rounded-lg border transition-all font-semibold ${
                  isActive && !id
                    ? "bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900 shadow-xs"
                    : "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`
              }
            >
              <MonitorPlay className="w-4 h-4 shrink-0" />
              {!isCollapsed && <span className="tracking-tight">Dashboard</span>}
            </NavLink>
            <button
              type="button"
              onClick={() => setIsCollapsed((prev) => !prev)}
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={`${isCollapsed ? "w-full flex justify-center" : ""} p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0`}
            >
              {isCollapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Active Project Switcher Dropdown */}
          {!isCollapsed && (
          <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-600 dark:text-zinc-400 uppercase font-bold tracking-wider">
              <span>Active Project</span>
              <FolderGit className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            </div>

            <div className="relative group">
              <select
                value={selectedProjectId}
                onChange={handleProjectSelect}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100 font-medium focus:outline-none appearance-none cursor-pointer pr-6 shadow-xs"
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id} className="bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100">
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500 absolute right-2 top-2.5 pointer-events-none" />
            </div>
            {selectedProject && (
              <div className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate pt-0.5 flex items-center justify-between font-semibold">
                <span>Stage</span>
                <span className="px-1.5 py-0.5 bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 text-[10px] uppercase font-semibold rounded">
                  {selectedProject.stage.replace("_", " ")}
                </span>
              </div>
            )}
          </div>
          )}
        </div>

        {/* Streamlined Project Navigation Menu */}
        <div className="px-2.5 space-y-1">
          {!isCollapsed && (
            <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center justify-between">
              <span>Analysis Pipeline</span>
            </div>
          )}
          {navItems.map((item, index) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.label}
                to={item.path}
                title={item.label}
                className={({ isActive }) =>
                  `flex items-center ${isCollapsed ? "justify-center px-2" : "space-x-2 px-2.5"} py-2 border transition-colors font-medium rounded-lg ${
                    isActive
                      ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100"
                      : "border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`
                }
              >
                {!isCollapsed && <span className="text-[11px] font-semibold opacity-60">{index + 1}.</span>}
                <Icon className="w-4 h-4 shrink-0" />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </div>

      </div>

      {/* Settings & Admin Bottom Links */}
      <div>
        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-1">
          {!isCollapsed && (
            <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              System
            </div>
          )}
          {enterpriseItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                title={item.label}
                className={({ isActive }) =>
                  `flex items-center ${isCollapsed ? "justify-center px-2" : "space-x-2 px-2.5"} py-1.5 border transition-colors font-medium rounded-lg ${
                    isActive
                      ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100"
                      : "border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </div>

        {/* User Profile Mini-card */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40">
          <div className={`flex items-center ${isCollapsed ? "justify-center" : "space-x-2.5"}`}>
            <div
              title={username || "Guest"}
              className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shrink-0 font-semibold"
            >
              <User className="w-4 h-4" />
            </div>
            {!isCollapsed && (
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {username || "Guest"}
                </span>
                <div className="flex items-center space-x-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-medium tracking-wide truncate">
                    {role ? role.replace('_', ' ') : "Viewer"}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
};


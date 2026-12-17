import React from "react";
import { Link, useLocation } from "react-router-dom";
import { LayoutGrid, LogOut, ChevronRight, User } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useUiStore } from "../../store/useUiStore";
import { useAuthStore } from "../../store/useAuthStore";
import { usePermissions } from "../../lib/usePermissions";
import { getProjects } from "../../api/client";

export const Header: React.FC = () => {
  const location = useLocation();
  const { toggleHamburger } = useUiStore();
  const { logout, username } = useAuthStore();
  const { role } = usePermissions();

  const projectMatch = location.pathname.match(/\/projects\/([^/]+)/);
  const currentProjectId = projectMatch ? projectMatch[1] : null;

  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
  });

  const activeProject = projects?.find((p) => p.id === currentProjectId);
  const displayProjectName = activeProject
    ? activeProject.name
    : currentProjectId
    ? currentProjectId.replace(/^proj-/, "").replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    : null;

  // Route display name mapping for breadcrumb
  const routeLabel = (() => {
    if (location.pathname.includes("/core-audit")) return "Core Audit";
    if (location.pathname.includes("/impact-audit")) return "Impact Audit";
    if (location.pathname.includes("/blueprint")) return "Blueprint Review";
    if (location.pathname.includes("/readiness")) return "Readiness";
    if (location.pathname.includes("/report")) return "Migration Report";
    if (location.pathname.includes("/testing")) return "Rust Testing";
    if (location.pathname === "/settings") return "Settings";
    if (location.pathname === "/account") return "Account";
    if (location.pathname === "/integrations") return "Integrations";
    if (location.pathname === "/privacy-security") return "Privacy & Security";
    return null;
  })();

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#111827]/95 text-slate-900 dark:text-slate-50 border-b border-slate-200 dark:border-slate-800 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between">
          {/* Left: Brand & Breadcrumb */}
          <div className="flex items-center space-x-3 min-w-0">
            <Link to="/" className="flex items-center space-x-2.5 shrink-0 group" aria-label="ALCHEMI Home">
              <div className="p-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs group-hover:bg-slate-800 dark:group-hover:bg-slate-200 transition-colors">
                <img src="/cpu.png" alt="ALCHEMI Logo" className="w-4 h-4 object-cover" />
              </div>
              <span className="font-brand text-lg tracking-tight text-slate-900 dark:text-slate-50">ALCHEMI</span>
            </Link>

            {/* Breadcrumb */}
            {(displayProjectName || routeLabel) && (
              <>
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block shrink-0" />
                <div className="hidden sm:flex items-center space-x-1.5 text-xs text-slate-500 dark:text-slate-400 min-w-0">
                  {displayProjectName && (
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[180px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 border border-slate-200 dark:border-slate-700 rounded-md">
                      {displayProjectName}
                    </span>
                  )}
                  {routeLabel && displayProjectName && (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                  )}
                  {routeLabel && (
                    <span className="font-medium text-slate-700 dark:text-slate-300 truncate">{routeLabel}</span>
                  )}
                </div>
              </>
            )}

            {/* Role badge */}
            {role && (
              <span className="hidden sm:inline text-[10px] px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold uppercase tracking-wide border border-slate-200 dark:border-slate-700 rounded-md">
                {role.replace('_', ' ')}
              </span>
            )}
          </div>

          {/* Right: Actions */}
          <div className="flex items-center space-x-2">
            {/* User Badge */}
            <div className="hidden sm:flex items-center space-x-2 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
              <div className="w-4 h-4 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center font-bold text-[10px]">
                <User className="w-3 h-3" />
              </div>
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[100px]">{username || "Guest"}</span>
            </div>

            {/* Logout Button */}
            <button
              onClick={logout}
              className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
              aria-label="Sign out"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>

            {/* Mobile Menu Button */}
            <button
              onClick={toggleHamburger}
              className="md:hidden p-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 transition-colors flex items-center space-x-1.5 font-semibold cursor-pointer"
              aria-label="Open navigation menu"
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="text-xs font-bold hidden sm:inline">MENU</span>
            </button>
          </div>
        </div>
      </header>
    </>
  );
};

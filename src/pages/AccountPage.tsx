import React from "react";
import { User, BadgeCheck, Activity, FolderGit, ShieldCheck, Cpu } from "lucide-react";
import { Card } from "../components/common/Card";
import { useAuthStore } from "../store/useAuthStore";
import { usePermissions } from "../lib/usePermissions";
import { ROLE_DISPLAY } from "../lib/permissions";
import { useQuery } from "@tanstack/react-query";
import { getProjects } from "../api/client";

export const AccountPage: React.FC = () => {
  const { username } = useAuthStore();
  const { role, can, canReview, hasElevatedAccess } = usePermissions();
  const roleInfo = ROLE_DISPLAY[role];

  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
  });

  const projectCount = projects?.length ?? 0;
  const activeProjects = projects?.filter((p) => p.stage !== "done") ?? [];
  const isLocalMode =
    typeof localStorage !== "undefined" ? localStorage.getItem("alchemi_local_mode") !== "false" : true;

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Account & Profile
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Workspace identity, role permissions, and execution mode.
          </p>
        </div>

        <div className="inline-flex items-center space-x-2 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs">
          <BadgeCheck className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {roleInfo.label}
          </span>
        </div>
      </div>

      {/* User Profile Card */}
      <Card
        title={
          <div className="flex items-center space-x-2">
            <User className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            <span>Profile</span>
          </div>
        }
      >
        <div className="flex items-center space-x-4">
          <div
            className="w-12 h-12 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center font-bold text-base shrink-0"
            aria-label={`Avatar for ${username}`}
          >
            {username ? username.substring(0, 2).toUpperCase() : "AD"}
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{username || "admin"}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {username ? `${username}@alchemi.ai` : "user@alchemi.ai"}
            </p>
            <div className="flex items-center space-x-2 flex-wrap gap-y-1 pt-0.5">
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium border border-slate-200 dark:border-slate-700">
                {roleInfo.label}
              </span>
              <span className="text-[11px] text-slate-600 dark:text-slate-400 font-medium flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{canReview ? "Blueprint Approval: Granted" : "Blueprint Approval: Restricted"}</span>
              </span>
            </div>
          </div>
        </div>
      </Card>

      {/* Workspace Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-1.5"
          role="region"
          aria-label="Project statistics"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Projects</span>
            <FolderGit className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </div>
          <span className="text-2xl font-bold text-slate-900 dark:text-white block tabular-nums">{projectCount}</span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Migration workspaces</p>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Active Pipelines</span>
            <Activity className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </div>
          <span className="text-2xl font-bold text-slate-900 dark:text-white block tabular-nums">
            {activeProjects.length}
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">In-progress migrations</p>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Execution Mode</span>
            <Cpu className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </div>
          <span className="text-lg font-bold text-slate-900 dark:text-white block">
            {isLocalMode ? "Local" : "Remote AI"}
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isLocalMode ? "Deterministic AST (zero credits)" : "External LLM endpoint"}
          </p>
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Approval Access</span>
            <ShieldCheck className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </div>
          <span className="text-2xl font-bold text-slate-900 dark:text-white block">
            {canReview ? "Full" : hasElevatedAccess ? "Elevated" : "Limited"}
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {can("manage_users") ? "Full workspace permissions" : canReview ? "Blueprint approval rights" : "View-only access"}
          </p>
        </div>
      </div>
    </div>
  );
};

import React from "react";
import { Shield, Lock, Server, HardDrive, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useUiStore } from "../store/useUiStore";

export const PrivacySecurityPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { addNotification } = useUiStore();

  const handleClearLocalData = () => {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("ema_") || k.startsWith("alchemi_") || k.startsWith("alchemi-"))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();
      queryClient.clear();
      addNotification("Local project cache and session data cleared.", "success");
    } catch {
      addNotification("Failed to clear local workspace storage.", "warning");
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 font-sans">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Privacy & Security
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Data handling, execution isolation, and local storage controls.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] space-y-2.5">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center">
            <Lock className="w-4 h-4 text-slate-700 dark:text-slate-300" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Local-First Processing</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            In Local Deterministic mode, uploaded Java files, audits, and generated Rust code stay in local workstation memory and workspace storage—zero external network calls are made.
          </p>
        </div>

        <div className="p-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] space-y-2.5">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center">
            <Server className="w-4 h-4 text-slate-700 dark:text-slate-300" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Explicit Remote AI Opt-In</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            External LLM requests only execute when Remote AI mode is explicitly enabled in Settings, with no silent fallback if the endpoint is unreachable.
          </p>
        </div>

        <div className="p-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] space-y-2.5">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center">
            <Shield className="w-4 h-4 text-slate-700 dark:text-slate-300" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Role-Based Access</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Workspace actions (project creation, blueprint approval, and developer configuration) are gated by role permissions.
          </p>
        </div>

        <div className="p-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] space-y-2.5">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center">
            <HardDrive className="w-4 h-4 text-slate-700 dark:text-slate-300" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Local Storage Control</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Cached source files, blueprints, and audit snapshots are stored in local workspace storage and can be wiped at any time.
          </p>
        </div>
      </div>

      <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">Clear Local Workspace Cache</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Removes cached Java sources, generated Rust code, and blueprint approvals from this workspace.
          </p>
        </div>
        <button
          type="button"
          onClick={handleClearLocalData}
          className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Cache</span>
        </button>
      </div>
    </div>
  );
};

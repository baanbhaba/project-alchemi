import React from "react";

export type BadgeVariant =
  | "low"
  | "medium"
  | "high"
  | "current"
  | "deprecated"
  | "eol"
  | "approved"
  | "pending"
  | "rejected"
  | "pass"
  | "fail"
  | "info";

interface BadgeProps {
  variant: BadgeVariant | string;
  label?: string;
  className?: string;
}

export const Badge: React.FC<BadgeProps> = ({ variant, label, className = "" }) => {
  const normalized = (variant || "").toLowerCase();

  let styles = "bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";

  if (["medium", "deprecated", "pending", "awaiting_approval", "analyzing"].includes(normalized)) {
    styles = "bg-slate-100 text-slate-800 border border-slate-300 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-600 font-semibold";
  } else if (["high", "eol", "rejected", "fail"].includes(normalized)) {
    styles = "bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 font-semibold";
  } else if (["current", "approved", "pass"].includes(normalized)) {
    styles = "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 font-semibold";
  } else if (["low", "info"].includes(normalized)) {
    styles = "bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30 font-medium";
  } else if (["ready", "active"].includes(normalized)) {
    styles = "bg-slate-900 text-white border border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100 font-semibold";
  }

  const displayText = label || variant;

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] uppercase tracking-wide font-mono rounded-md ${styles} ${className}`}
    >
      {displayText.toUpperCase()}
    </span>
  );
};

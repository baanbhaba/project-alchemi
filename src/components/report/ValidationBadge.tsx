import React from "react";
import type { ValidationResult } from "../../types/contracts";
import { TriangleAlert, CircleCheckBig, CircleX } from "lucide-react";

interface ValidationBadgeProps {
  validation: ValidationResult;
}

export const ValidationBadge: React.FC<ValidationBadgeProps> = ({ validation }) => {
  const isNoCoverage =
    validation.coverage_note.toLowerCase().includes("no test coverage") ||
    validation.tests_run === 0;

  if (isNoCoverage) {
    return (
      <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-200">
          <TriangleAlert className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
          <span className="font-semibold">Compiled · Static Checks Only</span>
          <span className="text-slate-500 dark:text-slate-400 font-sans">({validation.coverage_note})</span>
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
          0 UNIT TESTS
        </span>
      </div>
    );
  }

  if (validation.build_status === "pass") {
    const passPct =
      validation.tests_run > 0
        ? Math.round((validation.tests_passed / validation.tests_run) * 100)
        : 0;
    return (
      <div className="px-3 py-1.5 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 rounded-md flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center space-x-2 text-emerald-900 dark:text-emerald-200">
          <CircleCheckBig className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="font-semibold">
            {validation.tests_passed}/{validation.tests_run} Checks Passed
          </span>
          <span className="text-emerald-700/80 dark:text-emerald-300/80 font-sans truncate max-w-md">
            — {validation.coverage_note}
          </span>
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 font-bold tabular-nums">
          {passPct}% PASS
        </span>
      </div>
    );
  }

  return (
    <div className="px-3 py-2 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-md space-y-1 text-[11px] font-mono">
      <div className="flex items-center space-x-2 font-semibold text-rose-800 dark:text-rose-300">
        <CircleX className="w-3.5 h-3.5 shrink-0" />
        <span>Build / Verification Issues</span>
      </div>
      {validation.lint_issues.map((issue, idx) => (
        <p key={idx} className="text-[11px] text-rose-700 dark:text-rose-300/90 pl-5 font-sans">
          • {issue}
        </p>
      ))}
    </div>
  );
};

import React from "react";
import { Loader2 } from "lucide-react";

interface LoadingSkeletonProps {
  rows?: number;
  phase?: string;
  title?: string;
  description?: string;
}

export const LoadingSkeleton: React.FC<LoadingSkeletonProps> = ({
  rows = 4,
  phase,
  title,
  description,
}) => {
  const displayTitle = title || (phase ? `Loading ${phase}...` : "Loading...");

  return (
    <div className="space-y-4 font-sans select-none">
      <div className="p-4 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-center space-x-3">
        <Loader2 className="w-4 h-4 animate-spin text-slate-500 dark:text-slate-400 shrink-0" />
        <div>
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            {displayTitle}
          </div>
          {description && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{description}</p>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="p-4 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2.5 animate-pulse"
          >
            <div className="h-3.5 w-1/3 bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-3 w-2/3 bg-slate-100 dark:bg-slate-800/60 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
};

import React, { useState } from "react";
import { Columns, AlignJustify, Check, Copy, ChevronDown, ChevronRight, ShieldCheck, Cpu, MemoryStick, Terminal } from "lucide-react";

interface DiffViewerProps {
  diff: string;
  javaCode?: string;
  rustCode?: string;
  unitName?: string;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diff,
  javaCode = "",
  rustCode = "",
  unitName = "Module",
}) => {
  const [mode, setMode] = useState<"side-by-side" | "unified">("side-by-side");
  const [copiedRust, setCopiedRust] = useState(false);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

  const handleCopyRust = () => {
    navigator.clipboard.writeText(rustCode || diff);
    setCopiedRust(true);
    setTimeout(() => setCopiedRust(false), 2000);
  };

  const javaLines = javaCode ? javaCode.split("\n") : [];
  const rustLines = rustCode ? rustCode.split("\n") : [];
  const rustFnCount = (rustCode.match(/\b(?:pub\s+)?(?:async\s+)?fn\s+[a-zA-Z0-9_]+/g) || []).length;
  const rustStructCount = (rustCode.match(/\bpub\s+(?:struct|enum)\s+[a-zA-Z0-9_]+/g) || []).length;
  const unsafeCount = (rustCode.match(/\bunsafe\b/g) || []).length;
  const todoCount = (rustCode.match(/\b(?:todo|unimplemented)!\s*\(/g) || []).length;
  const hasAxumRouter = /\baxum::|Router::new\b/.test(rustCode);
  const hasSerde = /\b(?:Serialize|Deserialize)\b/.test(rustCode);
  const hasTokio = /\b(?:tokio|async\s+fn)\b/.test(rustCode);

  return (
    <div className="space-y-2 font-mono text-xs">
      {/* View Selector Controls Header */}
      <div className="flex flex-wrap items-center justify-between bg-slate-100 dark:bg-slate-900 px-3 py-2 rounded-t border-t border-x border-slate-200 dark:border-slate-800 gap-2 transition-colors">
        <div className="flex items-center space-x-2 text-[11px] text-slate-500">
          <span className="font-bold text-slate-900 dark:text-slate-100">{unitName}</span>
          <span>&mdash; Code Comparison &amp; Inspection</span>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={() => setShowTechnicalDetails(!showTechnicalDetails)}
            className="px-2.5 py-1 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded text-[10px] font-bold flex items-center space-x-1.5 transition-all cursor-pointer"
          >
            {showTechnicalDetails ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>Static Metrics</span>
          </button>

          <div className="flex items-center space-x-1 bg-white dark:bg-slate-950 p-1 rounded border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setMode("side-by-side")}
              className={`px-2.5 py-1 rounded text-[10px] font-bold flex items-center space-x-1.5 transition-all cursor-pointer ${
                mode === "side-by-side"
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              <span>Split View</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("unified")}
              className={`px-2.5 py-1 rounded text-[10px] font-bold flex items-center space-x-1.5 transition-all cursor-pointer ${
                mode === "unified"
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <AlignJustify className="w-3.5 h-3.5" />
              <span>Unified Diff</span>
            </button>
          </div>

          {rustCode && (
            <button
              type="button"
              onClick={handleCopyRust}
              className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] flex items-center space-x-1 border border-slate-700 font-bold transition-all cursor-pointer"
            >
              {copiedRust ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedRust ? "Copied Rust" : "Copy Rust"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Expandable Static Metrics Drawer */}
      {showTechnicalDetails && (
        <div className="bg-slate-50 dark:bg-slate-900/90 border-x border-b border-slate-200 dark:border-slate-800 p-3.5 rounded-b space-y-3 transition-colors">
          <div className="text-[11px] font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center space-x-2">
            <Cpu className="w-4 h-4" />
            <span>Measured Static Module Metrics ({unitName})</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
            <div className="bg-white dark:bg-slate-950 p-2.5 rounded border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center space-x-1.5 text-slate-800 dark:text-slate-200 font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Safety Scan</span>
              </div>
              <ul className="text-slate-600 dark:text-slate-400 text-[10px] space-y-0.5 font-sans">
                <li>• <strong>unsafe blocks:</strong> {unsafeCount}</li>
                <li>• <strong>todo!() / unimplemented!():</strong> {todoCount}</li>
              </ul>
            </div>

            <div className="bg-white dark:bg-slate-950 p-2.5 rounded border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center space-x-1.5 text-slate-800 dark:text-slate-200 font-bold">
                <MemoryStick className="w-3.5 h-3.5" />
                <span>Code Footprint</span>
              </div>
              <ul className="text-slate-600 dark:text-slate-400 text-[10px] space-y-0.5 font-sans">
                <li>• <strong>Line Count:</strong> {javaLines.length} Java ➔ {rustLines.length} Rust</li>
                <li>• <strong>Symbols:</strong> {rustStructCount} struct(s), {rustFnCount} fn(s)</li>
              </ul>
            </div>

            <div className="bg-white dark:bg-slate-950 p-2.5 rounded border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center space-x-1.5 text-slate-800 dark:text-slate-200 font-bold">
                <Terminal className="w-3.5 h-3.5" />
                <span>Detected Crates / Pattern</span>
              </div>
              <ul className="text-slate-600 dark:text-slate-400 text-[10px] space-y-0.5 font-sans">
                <li>• <strong>Router / HTTP:</strong> {hasAxumRouter ? "Axum Router detected" : "Standard Rust module (no HTTP router)"}</li>
                <li>• <strong>Serialization / Async:</strong> {hasSerde ? "Serde derives" : "Plain structs"} · {hasTokio ? "async fn" : "sync fn"}</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Split View */}
      {mode === "side-by-side" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 bg-slate-950 border border-slate-800 rounded-b p-3 transition-colors">
          {/* Legacy Java Side */}
          <div className="space-y-1.5 min-w-0">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="flex items-center space-x-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400/80" />
                <span>Legacy Java Source</span>
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">{javaLines.length} lines</span>
            </div>
            <div className="max-h-[440px] overflow-y-auto font-mono text-[11px] text-slate-300 leading-relaxed bg-slate-900/60 p-2.5 rounded border border-slate-800/80 border-l-2 border-l-rose-500/50 space-y-0.5">
              {javaLines.map((line, idx) => (
                <div key={idx} className="flex hover:bg-slate-800/50 rounded-xs">
                  <span className="w-8 select-none text-slate-600 text-right pr-2.5 shrink-0 tabular-nums">{idx + 1}</span>
                  <span className="whitespace-pre overflow-x-auto text-slate-300">{line}</span>
                </div>
              ))}
              {javaLines.length === 0 && <span className="italic text-slate-500">No Java source available</span>}
            </div>
          </div>

          {/* Migrated Rust Side */}
          <div className="space-y-1.5 min-w-0">
            <div className="text-[10px] font-bold text-slate-300 uppercase tracking-wider flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="flex items-center space-x-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                <span>{hasAxumRouter ? "Migrated Rust (Axum)" : "Migrated Rust Source"}</span>
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">{rustLines.length} lines</span>
            </div>
            <div className="max-h-[440px] overflow-y-auto font-mono text-[11px] text-slate-100 leading-relaxed bg-slate-900/60 p-2.5 rounded border border-slate-800/80 border-l-2 border-l-emerald-500/60 space-y-0.5">
              {rustLines.map((line, idx) => (
                <div key={idx} className="flex hover:bg-slate-800/50 rounded-xs">
                  <span className="w-8 select-none text-slate-600 text-right pr-2.5 shrink-0 tabular-nums">{idx + 1}</span>
                  <span className="whitespace-pre overflow-x-auto text-slate-100">{line}</span>
                </div>
              ))}
              {rustLines.length === 0 && <span className="italic text-slate-500">No Rust code generated yet for this step</span>}
            </div>
          </div>
        </div>
      )}

      {/* Unified Diff View */}
      {mode === "unified" && (
        <div className="bg-slate-950 text-slate-300 border border-slate-800 rounded-b p-3 font-mono text-xs overflow-x-auto leading-relaxed max-h-[440px] transition-colors">
          {diff.split("\n").map((line, idx) => {
            let style = "text-zinc-400";
            let bg = "";

            if (line.startsWith("+") && !line.startsWith("+++")) {
              style = "text-emerald-400 font-semibold";
              bg = "bg-emerald-950/30 -mx-3 px-3 block";
            } else if (line.startsWith("-") && !line.startsWith("---")) {
              style = "text-red-400 opacity-90 line-through";
              bg = "bg-red-950/30 -mx-3 px-3 block";
            } else if (line.startsWith("@")) {
              style = "text-indigo-400 font-semibold";
              bg = "bg-zinc-900 -mx-3 px-3 block";
            } else if (line.startsWith("---") || line.startsWith("+++")) {
              style = "text-zinc-500 font-bold";
            }

            return (
              <div key={idx} className={`${bg} ${style} whitespace-pre`}>
                {line}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useRef, useState } from "react";
import { Terminal as TerminalIcon, Square, Trash2, CornerDownLeft } from "lucide-react";

export interface TerminalLine {
  id: string;
  kind: "cmd" | "stdout" | "stderr" | "info" | "success" | "error";
  text: string;
}

interface CargoTerminalProps {
  lines: TerminalLine[];
  isRunning: boolean;
  toolchainAvailable: boolean;
  activeCommand: string | null;
  onRunCommand: (command: string) => void;
  onStop: () => void;
  onClear: () => void;
}

const QUICK_COMMANDS = [
  "cargo check",
  "cargo test",
  "cargo test -- --nocapture",
  "ls",
  "cat Cargo.toml",
];

function lineColorClass(line: TerminalLine): string {
  const t = line.text;
  if (line.kind === "cmd") return "text-slate-100 font-semibold";
  if (line.kind === "error" || /\berror(?:\[E\d+\])?:|\bFAILED\b/.test(t)) return "text-rose-400";
  if (line.kind === "success" || /\btest\s+\S+\s+\.\.\.\s+ok\b|^\s*Finished\b/.test(t)) return "text-emerald-400";
  if (/^\s*(?:Compiling|Checking|Running|Updating|Locking|Adding)\b/.test(t)) return "text-indigo-300";
  if (/\bwarning:/.test(t)) return "text-slate-300";
  if (line.kind === "info") return "text-slate-400";
  if (line.kind === "stderr") return "text-slate-300";
  return "text-slate-200";
}

export const CargoTerminal: React.FC<CargoTerminalProps> = ({
  lines,
  isRunning,
  toolchainAvailable,
  activeCommand,
  onRunCommand,
  onStop,
  onClear,
}) => {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines, isRunning]);

  const submitCommand = (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 30));
    setHistoryIdx(-1);
    setInput("");
    onRunCommand(cmd);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!isRunning) submitCommand(input);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setInput(history[nextIdx]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput("");
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx]);
      }
    }
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 text-slate-100 overflow-hidden shadow-xs flex flex-col">
      {/* Terminal Top Bar */}
      <div className="px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <TerminalIcon className="w-3.5 h-3.5 text-indigo-400" />
          <span className="text-xs font-mono font-semibold text-slate-200">
            alchemi@rust-crate:~/crate
          </span>
          {isRunning && (
            <span className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono text-indigo-300">
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
              <span>{activeCommand || "running"}</span>
            </span>
          )}
        </div>

        <div className="flex items-center space-x-1.5">
          {isRunning && (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex items-center space-x-1 px-2 py-1 rounded text-[11px] font-mono bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>Stop</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClear}
            title="Clear terminal"
            className="inline-flex items-center space-x-1 px-2 py-1 rounded text-[11px] font-mono text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Quick Command Chips */}
      <div className="px-3 py-1.5 bg-slate-900/60 border-b border-slate-800/80 flex flex-wrap items-center gap-1.5">
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={isRunning || (cmd.startsWith("cargo") && !toolchainAvailable)}
            onClick={() => submitCommand(cmd)}
            className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-[10.5px] font-mono text-slate-300 border border-slate-700/80 disabled:opacity-40 cursor-pointer transition-colors"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Output Stream */}
      <div
        ref={scrollRef}
        data-testid="cargo-terminal-output"
        className="p-3.5 font-mono text-[11.5px] leading-relaxed h-64 overflow-y-auto space-y-0.5 select-text"
      >
        {lines.map((line) => (
          <div key={line.id} className={`whitespace-pre-wrap break-words ${lineColorClass(line)}`}>
            {line.text}
          </div>
        ))}
      </div>

      {/* Interactive Command Prompt */}
      <div className="px-3.5 py-2 bg-slate-900/90 border-t border-slate-800 flex items-center space-x-2 font-mono text-xs">
        <span className="text-indigo-400 font-bold shrink-0">$</span>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isRunning}
          placeholder={
            toolchainAvailable
              ? "Type cargo test, cargo check, ls, cat src/lib.rs, help..."
              : "Type ls, cat Cargo.toml, help (cargo offline)..."
          }
          aria-label="Cargo terminal command input"
          className="flex-1 bg-transparent text-slate-100 placeholder-slate-500 focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          disabled={isRunning || !input.trim()}
          onClick={() => submitCommand(input)}
          className="inline-flex items-center space-x-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] border border-slate-700 disabled:opacity-40 cursor-pointer"
        >
          <CornerDownLeft className="w-3 h-3" />
          <span>Run</span>
        </button>
      </div>
    </div>
  );
};

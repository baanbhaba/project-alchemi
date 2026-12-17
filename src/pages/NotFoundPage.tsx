import React, { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Undo2, LayoutDashboard, AlertTriangle, Sun, Moon } from "lucide-react";
import { useUiStore } from "../store/useUiStore";

interface NotFoundPageProps {
  code?: string;
  message?: string;
}

export const NotFoundPage: React.FC<NotFoundPageProps> = ({ code, message }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isDarkMode, toggleDarkMode } = useUiStore();
  const resolvedCode = code || "404";
  const [glitch, setGlitch] = useState(resolvedCode);
  const [frame, setFrame] = useState(0);
  const [typed, setTyped] = useState("");
  const fullText =
    message ||
    (location.pathname === "/no-project"
      ? "> ERR_NO_PROJECT (404): No active project selected. Upload or select a project from the Dashboard."
      : `> ERROR: Route '${location.pathname}' does not exist in this execution context.`);

  // Sync dark mode class with documentElement
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [isDarkMode]);

  // Glitch animation on the error code
  useEffect(() => {
    const glitchFrames = [
      resolvedCode,
      resolvedCode.replace(/0|O/g, "Ø"),
      resolvedCode,
      resolvedCode.slice(0, -1) + "▓",
      resolvedCode,
      "▓▓▓",
      resolvedCode,
    ];
    let count = 0;
    const iv = setInterval(() => {
      setGlitch(glitchFrames[count % glitchFrames.length]);
      setFrame((f) => f + 1);
      count++;
      if (count >= glitchFrames.length * 3) clearInterval(iv);
    }, 80);
    return () => clearInterval(iv);
  }, [resolvedCode]);

  // Typewriter for the error line
  useEffect(() => {
    let i = 0;
    const iv = setInterval(() => {
      if (i <= fullText.length) {
        setTyped(fullText.slice(0, i));
        i++;
      } else {
        clearInterval(iv);
      }
    }, 22);
    return () => clearInterval(iv);
  }, [fullText]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0b0f19] text-slate-900 dark:text-slate-100 font-mono flex flex-col items-center justify-center p-6 select-none relative transition-colors">
      {/* Theme Toggle Button */}
      <div className="absolute top-4 right-4 z-20">
        <button
          type="button"
          onClick={toggleDarkMode}
          className="p-2.5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label={isDarkMode ? "Switch to light mode" : "Switch to dark mode"}
          title={isDarkMode ? "Switch to light mode" : "Switch to dark mode"}
        >
          {isDarkMode ? <Sun className="w-4 h-4 text-indigo-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
        </button>
      </div>

      <div className="relative z-10 max-w-xl w-full space-y-8 text-center">
        {/* Big glitch number */}
        <div className="relative">
          <span
            className="text-[120px] md:text-[180px] font-extrabold leading-none tracking-tighter"
            style={{
              color: frame % 6 < 1 ? "#4f46e5" : isDarkMode ? "#f1f5f9" : "#0f172a",
              textShadow:
                frame % 7 < 2
                  ? "3px 0 #4f46e5, -3px 0 #6366f1"
                  : isDarkMode
                  ? "2px 0 #4f46e5, -2px 0 #64748b"
                  : "2px 0 #4f46e5, -2px 0 #94a3b8",
              transition: "text-shadow 0.05s, color 0.05s",
            }}
          >
            {glitch}
          </span>
          {/* Indigo underline pulse */}
          <div className="h-1 bg-indigo-500 rounded-full mt-2 mx-auto w-24 animate-pulse" />
        </div>

        {/* System error block */}
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left space-y-3 shadow-xs transition-colors">
          <div className="flex items-center space-x-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <AlertTriangle className="w-4 h-4 text-indigo-500 shrink-0" />
            <span className="text-slate-700 dark:text-slate-300 text-xs font-semibold uppercase tracking-widest">
              ALCHEMI — Kernel Panic
            </span>
          </div>

          {/* Typewriter error line */}
          <div className="text-xs text-rose-600 dark:text-rose-400 font-bold min-h-[1.5rem] break-all">
            {typed}
            <span className="animate-pulse">█</span>
          </div>

          <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
            <div>
              <span className="font-semibold text-slate-800 dark:text-slate-200">Code:</span>{" "}
              {location.pathname === "/no-project" ? "ERR_NO_PROJECT (404)" : "ROUTE_NOT_FOUND (404)"}
            </div>
            <div>
              {location.pathname === "/no-project"
                ? "Select or upload a project from the Dashboard to continue."
                : "The requested page could not be found."}
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <button
            id="notfound-go-back"
            onClick={() => navigate(-1)}
            className="flex items-center space-x-2 px-5 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg transition-all duration-150 cursor-pointer group"
          >
            <Undo2 className="w-4 h-4 transition-transform" />
            <span>Go Back</span>
          </button>
          <button
            id="notfound-go-dashboard"
            onClick={() => navigate("/")}
            className="flex items-center space-x-2 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 border border-slate-900 dark:border-slate-100 text-xs font-semibold rounded-lg transition-all duration-150 cursor-pointer group"
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>Return to Dashboard</span>
          </button>
        </div>

        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-sans">
          ALCHEMI Code Transformation Engine • Build {import.meta.env?.VITE_BUILD_ID || "dev"}
        </p>
      </div>
    </div>
  );
};

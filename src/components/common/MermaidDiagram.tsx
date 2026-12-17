import React, { useEffect, useId, useRef, useState } from "react";
import { TriangleAlert, Maximize2, X, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import { useUiStore } from "../../store/useUiStore";

interface MermaidDiagramProps {
  chart: string;
  id: string;
}

function hashChart(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = ({ chart, id }) => {
  const reactUid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const containerRef = useRef<HTMLDivElement>(null);
  const [svgContent, setSvgContent] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const { isDarkMode } = useUiStore();

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  useEffect(() => {
    let isMounted = true;

    const renderChart = async () => {
      try {
        setIsLoading(true);
        setRenderError(null);

        // Dynamically load mermaid only when a diagram actually needs rendering (saves ~650kB initial bundle)
        const mermaidModule = await import("mermaid");
        const mermaid = mermaidModule.default;

        mermaid.initialize({
          startOnLoad: false,
          theme: isDarkMode ? "dark" : "default",
          securityLevel: "loose",
          themeVariables: {
            isDarkMode,
            background: isDarkMode ? "#18181b" : "#ffffff",
            primaryColor: isDarkMode ? "#27272a" : "#f4f4f5",
            primaryTextColor: isDarkMode ? "#fafafa" : "#09090b",
            primaryBorderColor: isDarkMode ? "#3f3f46" : "#e4e4e7",
            lineColor: isDarkMode ? "#a1a1aa" : "#71717a",
            secondaryColor: isDarkMode ? "#27272a" : "#e4e4e7",
            tertiaryColor: isDarkMode ? "#3f3f46" : "#d4d4d8",
          },
        });

        const cleanId = `mermaid-${id.replace(/[^a-zA-Z0-9]/g, "-")}-${hashChart(chart)}-${reactUid}-${isDarkMode ? "d" : "l"}`;
        const staleEl = document.getElementById(cleanId);
        if (staleEl) staleEl.remove();
        // Sanitize single quotes in Mermaid diagram definitions to prevent parser crashes
        let sanitizedChart = chart;
        sanitizedChart = sanitizedChart.replace(/\bas\s+'([^']*)'/g, 'as "$1"');
        sanitizedChart = sanitizedChart.replace(/\bparticipant\s+'([^']*)'/g, 'participant "$1"');
        sanitizedChart = sanitizedChart.replace(/\[\s*'([^']*)'\s*\]/g, '["$1"]');
        sanitizedChart = sanitizedChart.replace(/\(\s*'([^']*)'\s*\)/g, '("$1")');

        const { svg } = await mermaid.render(cleanId, sanitizedChart);
        if (isMounted) {
          setSvgContent(svg);
        }
      } catch (err) {
        if (isMounted) {
          setRenderError(err instanceof Error ? err.message : "Failed to render Mermaid diagram");
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    renderChart();

    return () => {
      isMounted = false;
    };
  }, [chart, id, isDarkMode, reactUid]);

  if (renderError) {
    return (
      <div className="p-3 bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-200 font-mono space-y-1">
        <div className="flex items-center space-x-1.5 font-semibold">
          <TriangleAlert className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
          <span>Diagram Render Warning</span>
        </div>
        <p className="text-[11px] font-sans text-slate-600 dark:text-slate-400">
          Raw representation retained for audit trace.
        </p>
        <pre className="mt-2 p-2 bg-zinc-950 border border-zinc-800 rounded text-[10px] text-zinc-400 overflow-x-auto whitespace-pre">
          {chart}
        </pre>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="p-4 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded flex items-center justify-center space-x-2 text-xs text-zinc-400 font-mono animate-pulse">
        <div className="w-3 h-3 border-[1.5px] border-slate-500 border-t-transparent rounded-full animate-spin" />
        <span>Rendering diagram...</span>
      </div>
    );
  }

  return (
    <>
      <div className="relative group">
        <div
          ref={containerRef}
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            setIsFullscreen(true);
          }}
          title="Click to expand diagram"
          className="p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto flex justify-center cursor-zoom-in hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
          dangerouslySetInnerHTML={{ __html: svgContent }}
        />
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            setIsFullscreen(true);
          }}
          aria-label="Expand diagram"
          title="Expand diagram"
          className="absolute top-2.5 right-2.5 p-1.5 rounded-md bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {isFullscreen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setIsFullscreen(false)}
        >
          <div
            className="relative w-full h-full max-w-6xl max-h-[90vh] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Controls */}
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  title="Zoom in"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2)))}
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  title="Zoom out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                  title="Reset view"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <span className="ml-2 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                aria-label="Close diagram"
                title="Close (Esc)"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Interactive Pan & Zoom Canvas */}
            <div
              className={`flex-1 overflow-hidden flex items-center justify-center bg-slate-50 dark:bg-slate-950 select-none ${
                isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.15 : -0.15;
                setZoom((z) => Math.min(3, Math.max(0.25, +(z + delta).toFixed(2))));
              }}
              onMouseDown={(e) => {
                setIsDragging(true);
                dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
              }}
              onMouseMove={(e) => {
                if (!isDragging) return;
                setPan({ x: e.clientX - dragStart.current.x, y: e.clientY - dragStart.current.y });
              }}
              onMouseUp={() => setIsDragging(false)}
              onMouseLeave={() => setIsDragging(false)}
            >
              <div
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: "center center",
                }}
                className="w-[85%] h-[85%] flex items-center justify-center transition-transform duration-75 [&_svg]:w-full [&_svg]:h-full [&_svg]:max-w-none"
                dangerouslySetInnerHTML={{ __html: svgContent }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};

import React from "react";
import { AlertTriangle, RefreshCcw, LayoutDashboard } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: React.ErrorInfo | null;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    this.setState({ errorInfo });
    console.error("[ErrorBoundary] Uncaught error:", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      const isDev = import.meta.env?.DEV;

      return (
        <div className="min-h-screen bg-slate-50 dark:bg-[#0b0f19] text-slate-900 dark:text-slate-100 font-sans flex flex-col items-center justify-center p-6 transition-colors">
          <div className="max-w-lg w-full space-y-6">
            {/* Icon + heading */}
            <div className="text-center space-y-3">
              <div className="w-14 h-14 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-7 h-7 text-rose-600 dark:text-rose-400" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Something went wrong</h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 font-medium">
                  An unexpected error occurred. Your data is safe — this is a display issue only.
                </p>
              </div>
            </div>

            {/* Error detail (dev only) */}
            {isDev && this.state.error && (
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs shadow-xs">
                <div className="flex items-center space-x-2 text-rose-600 dark:text-rose-400 font-semibold">
                  <span>Error</span>
                </div>
                <code className="block text-rose-700 dark:text-rose-300 break-all whitespace-pre-wrap font-mono">
                  {this.state.error.message}
                </code>
                {this.state.errorInfo?.componentStack && (
                  <details className="mt-2">
                    <summary className="text-slate-500 cursor-pointer hover:text-slate-700 dark:hover:text-slate-300 transition-colors">
                      Component stack
                    </summary>
                    <code className="block text-slate-600 dark:text-slate-500 text-[10px] mt-2 whitespace-pre-wrap break-all font-mono">
                      {this.state.errorInfo.componentStack}
                    </code>
                  </details>
                )}
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                id="error-boundary-retry"
                onClick={this.handleReset}
                className="flex-1 flex items-center justify-center space-x-2 px-4 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-sm font-semibold rounded-lg transition-all cursor-pointer"
              >
                <RefreshCcw className="w-4 h-4" />
                <span>Try Again</span>
              </button>
              <button
                id="error-boundary-home"
                onClick={() => {
                  this.handleReset();
                  window.location.hash = "/";
                }}
                className="flex-1 flex items-center justify-center space-x-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-sm font-semibold border border-slate-900 dark:border-slate-100 rounded-lg transition-all cursor-pointer"
              >
                <LayoutDashboard className="w-4 h-4" />
                <span>Go to Dashboard</span>
              </button>
            </div>

            <p className="text-center text-xs text-slate-500">
              ALCHEMI &mdash; If this keeps happening, try clearing your local workspace cache or signing out.
            </p>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

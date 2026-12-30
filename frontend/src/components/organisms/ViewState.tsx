import React from "react";
import { Loader2, Inbox, AlertCircle, WifiOff, Lock, RefreshCw } from "lucide-react";
import Button from "../atoms/Button";

export type ViewState = "loading" | "empty" | "error" | "offline" | "forbidden" | "content";

interface ViewStateProps {
  state: ViewState;
  message?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
  children?: React.ReactNode;
  /**
   * The data on screen is older than the last refresh. The page keeps showing
   * the last good rows instead of blanking them, and says so above them.
   */
  stale?: boolean;
  staleMessage?: string;
}

const ICONS: Record<ViewState, React.ElementType | null> = {
  loading: Loader2,
  empty: Inbox,
  error: AlertCircle,
  offline: WifiOff,
  forbidden: Lock,
  content: null,
};

const MESSAGES: Record<ViewState, string> = {
  loading: "Loading data…",
  empty: "No data available",
  error: "Failed to load",
  offline: "Offline — using saved data",
  forbidden: "You do not have access to this.",
  content: "",
};

export function StaleBanner({
  message = "Showing saved data. The last refresh failed.",
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-warning/25 bg-warning-50 px-3.5 py-2.5 text-sm text-warning-700"
    >
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </Button>
      )}
    </div>
  );
}

export default function ViewState({
  state,
  message,
  onRetry,
  onDismiss,
  className = "",
  children,
  stale = false,
  staleMessage,
}: ViewStateProps) {
  if (state === "content") {
    if (!stale) return <div className={className}>{children}</div>;
    return (
      <div className={className}>
        <StaleBanner message={staleMessage} onRetry={onRetry} />
        {children}
      </div>
    );
  }

  const Icon = ICONS[state];

  return (
    <div
      role={state === "error" ? "alert" : "status"}
      className={`card flex flex-col items-center justify-center p-10 text-center ${className}`}
    >
      {Icon && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          <Icon
            className={`h-6 w-6 stroke-[1.75] ${state === "loading" ? "animate-spin text-brand-800" : ""}`}
            aria-hidden="true"
          />
        </div>
      )}
      <h3 className="text-heading mb-1">{message ?? MESSAGES[state]}</h3>
      {state === "error" && onRetry && (
        <Button variant="primary" size="sm" onClick={onRetry} className="mt-4">
          Retry
        </Button>
      )}
      {state === "offline" && (
        <div className="mt-4 flex items-center justify-center gap-3">
          <span className="text-caption">Last synced {message ?? "—"}</span>
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Sync
            </Button>
          )}
        </div>
      )}
      {state === "forbidden" && onDismiss && (
        <Button variant="secondary" size="sm" onClick={onDismiss} className="mt-4">
          Back
        </Button>
      )}
    </div>
  );
}

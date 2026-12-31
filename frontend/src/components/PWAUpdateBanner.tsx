import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { applyServiceWorkerUpdate, onServiceWorkerUpdate } from "../serviceWorkerRegistration";

/**
 * Deliberate update prompt. The service worker installs into `waiting`; the
 * user decides when to swap builds, so in-progress forms are never interrupted.
 */
export default function PWAUpdateBanner() {
  const [available, setAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => onServiceWorkerUpdate(() => setAvailable(true)), []);

  // Auto-apply only when no form control is focused, so an open form is not
  // interrupted. Otherwise the banner waits for the user's confirmation.
  useEffect(() => {
    if (!available || dismissed) return;
    const isFormFocused = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el.isContentEditable
      );
    };
    if (isFormFocused()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      // Check again right before applying, in case a form gained focus while
      // waiting. Cancel the reload in that case instead of interrupting input.
      if (cancelled || isFormFocused()) return;
      void applyServiceWorkerUpdate();
    }, 4000);
    const onFocusIn = () => {
      if (isFormFocused()) window.clearTimeout(timer);
    };
    window.addEventListener("focusin", onFocusIn);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("focusin", onFocusIn);
    };
  }, [available, dismissed]);

  if (!available || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 top-0 z-[70] flex flex-wrap items-center justify-center gap-3 border-b border-slate-700 dark:border-slate-600 bg-slate-900 dark:bg-slate-950 px-4 py-2 text-sm text-white shadow-lg"
    >
      <RefreshCw className="h-4 w-4 text-amber-300" aria-hidden="true" />
      <span>A newer version of Termly is ready.</span>
      <button
        type="button"
        className="rounded-md bg-white dark:bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-100 disabled:opacity-60"
        disabled={applying}
        onClick={async () => {
          setApplying(true);
          await applyServiceWorkerUpdate();
        }}
      >
        {applying ? "Updating…" : "Reload to update"}
      </button>
      <button
        type="button"
        className="rounded-md p-1 text-slate-500 dark:text-slate-200 hover:bg-slate-800 hover:text-white"
        aria-label="Dismiss update notice"
        onClick={() => setDismissed(true)}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

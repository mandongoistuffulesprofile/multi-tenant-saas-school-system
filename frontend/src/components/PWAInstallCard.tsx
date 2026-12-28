import React, { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Download, X } from "lucide-react";
import { onInstallPromptReady } from "../lib/installPrompt";

type InstallState =
  | { kind: "ready"; prompt: unknown }
  | { kind: "none" };

const SUPPRESSED_PREFIXES = [
  "/login",
  "/forgot-password",
  "/auth/",
  "/parent/activate",
  "/parent/forgot",
  "/invite/accept",
  "/v/",
  "/gate",
];

export default function PWAInstallCard({
  canInstall,
  onInstallRequest,
}: {
  canInstall: boolean | null;
  onInstallRequest: () => Promise<boolean>;
}) {
  const location = useLocation();
  const [state, setState] = useState<InstallState>({ kind: "none" });
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem("pwa_install_dismissed") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    let mounted = true;

    if (canInstall !== true) {
      setState({ kind: "none" });
      return;
    }

    const ready = (event: unknown) => {
      if (!mounted) return;
      // Ignore the null replay that means "no install prompt available"; only
      // a real beforeinstallprompt event makes the button actionable.
      if (!event) return;
      setState({ kind: "ready", prompt: event });
    };

    onInstallPromptReady(ready);
    return () => {
      mounted = false;
    };
  }, [canInstall]);

  // The root path is the public cover page for logged-out visitors; do not
  // cover it with an install card.
  const suppressed =
    location.pathname === "/" ||
    SUPPRESSED_PREFIXES.some((prefix) => location.pathname.startsWith(prefix));

  if (suppressed || dismissed || state.kind !== "ready") {
    return null;
  }

  return (
    <div className="fixed bottom-20 md:bottom-4 right-4 z-40 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/95 p-1.5 backdrop-blur shadow-lg">
      <button
        type="button"
        className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
        onClick={() =>
          onInstallRequest().then((accepted) => {
            if (accepted) setState({ kind: "none" });
          })
        }
      >
        <Download className="h-4 w-4 text-emerald-700" aria-hidden="true" />
        Install Termly
      </button>
      <button
        type="button"
        aria-label="Dismiss install prompt"
        onClick={() => {
          setDismissed(true);
          try {
            sessionStorage.setItem("pwa_install_dismissed", "1");
          } catch {
            /* ignore */
          }
        }}
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";

const WARN_AFTER_MS = 45 * 60 * 1000;
const SIGN_OUT_AFTER_MS = 60 * 60 * 1000;
const CHECK_EVERY_MS = 30 * 1000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "touchstart", "scroll", "visibilitychange"] as const;

/**
 * Client-side companion to the server's refresh idle timeout. Teachers who are
 * actively marking never see it; an abandoned staffroom session gets a
 * "Still there?" dialog and then signs out locally, keeping the outbox.
 */
export default function SessionIdleWarning() {
  const userId = useAuthStore((state) => state.userId);
  const tenantId = useAuthStore((state) => state.tenantId);
  const [open, setOpen] = useState(false);
  const lastActivity = useRef<number>(Date.now());

  useEffect(() => {
    if (!userId || !tenantId) {
      setOpen(false);
      return;
    }
    lastActivity.current = Date.now();
    const touch = () => {
      lastActivity.current = Date.now();
    };
    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, touch, { passive: true }));

    const timer = window.setInterval(() => {
      const idle = Date.now() - lastActivity.current;
      if (idle >= SIGN_OUT_AFTER_MS) {
        setOpen(false);
        void api
          .post("/auth/logout")
          .catch(() => undefined)
          .finally(() => {
            useAuthStore.getState().clearAuth();
            window.location.assign("/login");
          });
        return;
      }
      if (idle >= WARN_AFTER_MS) setOpen(true);
    }, CHECK_EVERY_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, touch));
      window.clearInterval(timer);
    };
  }, [userId, tenantId]);

  if (!open) return null;

  const sw = typeof document !== "undefined" && document.documentElement.lang.startsWith("sw");
  const stay = async () => {
    lastActivity.current = Date.now();
    setOpen(false);
    try {
      await api.post("/auth/refresh");
    } catch {
      /* the next request retries refresh or signs out on explicit rejection */
    }
  };
  const signOut = async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      /* ignore */
    }
    useAuthStore.getState().clearAuth();
    setOpen(false);
    window.location.assign("/login");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="idle-warning-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900 dark:bg-slate-950/50 p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-xl">
        <h2 id="idle-warning-title" className="text-lg font-semibold text-brand-900">
          {sw ? "Bado uko hapo?" : "Still there?"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          {sw
            ? "Kipindi chako kitafungwa baada ya dakika 60 bila shughuli. Kazi iliyosubiri kuhifadhiwa itabaki kwenye kifaa hiki."
            : "Your session will close after 60 minutes without activity. Work waiting to sync stays on this device."}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 px-4 text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
          >
            {sw ? "Toka" : "Sign out"}
          </button>
          <button
            type="button"
            onClick={() => void stay()}
            className="inline-flex min-h-11 items-center rounded-lg bg-brand-800 px-4 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
          >
            {sw ? "Endelea" : "Stay signed in"}
          </button>
        </div>
      </div>
    </div>
  );
}

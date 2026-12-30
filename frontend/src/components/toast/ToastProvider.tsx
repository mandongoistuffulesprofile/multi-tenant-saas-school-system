import React, { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { toast as emitToast, subscribe } from "../../lib/toast";
import type { Toast as ToastItem } from "../../lib/toast";

type ToastContextValue = {
  toast: (
    message: string,
    options?: { title?: string; type?: "success" | "error" | "info" | "warning"; duration?: number },
  ) => string;
};

const ToastContext = createContext<ToastContextValue | null>(null);
const MAX_VISIBLE_TOASTS = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const addToast = useCallback(
    (
      message: string,
      options: { title?: string; type?: "success" | "error" | "info" | "warning"; duration?: number } = {},
    ) => {
      return emitToast(message, options);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    const unsub = subscribe((incoming) => {
      if (incoming.dismissed || incoming.duration === 0) {
        setToasts((prev) => prev.filter((x) => x.id !== incoming.id));
        return;
      }
      setToasts((prev) => [...prev.slice(-(MAX_VISIBLE_TOASTS - 1)), incoming]);
    });
    return () => {
      unsub();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ toast: addToast }}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a ToastProvider");
  return ctx;
}

function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-label="Notifications"
      className="fixed bottom-4 right-4 z-[100] flex w-[calc(100vw-2rem)] max-w-sm flex-col-reverse gap-2.5 pointer-events-none"
    >
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={() => onDismiss(item.id)} />
      ))}
    </div>
  );
}

const TYPE_STYLES: Record<
  ToastItem["type"],
  { bg: string; border: string; title: string; body: string; iconColor: string; Icon: React.ElementType }
> = {
  success: {
    bg: "bg-white dark:bg-slate-800",
    border: "border-emerald-300 dark:border-emerald-800",
    title: "text-slate-900 dark:text-slate-100 dark:text-slate-50",
    body: "text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50",
    iconColor: "text-emerald-700 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  error: {
    bg: "bg-red-50 dark:bg-red-950/40",
    border: "border-red-300 dark:border-red-800",
    title: "text-red-950",
    body: "text-red-900 dark:text-red-300",
    iconColor: "text-red-700 dark:text-red-300",
    Icon: AlertCircle,
  },
  warning: {
    bg: "bg-amber-50 dark:bg-amber-950/40",
    border: "border-amber-300 dark:border-amber-800",
    title: "text-amber-950 dark:text-amber-300",
    body: "text-amber-900 dark:text-amber-300",
    iconColor: "text-amber-700 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  info: {
    bg: "bg-white dark:bg-slate-800",
    border: "border-slate-300 dark:border-slate-700 dark:border-slate-600",
    title: "text-slate-900 dark:text-slate-100 dark:text-slate-50",
    body: "text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50",
    iconColor: "text-brand-800",
    Icon: Info,
  },
};

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const { t } = useTranslation();
  const [paused, setPaused] = useState(false);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef(item.duration);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    if (!Number.isFinite(item.duration) || item.duration <= 0) return;
    if (paused) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
      return;
    }

    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      onDismiss();
    }, remainingRef.current);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [item.duration, paused, onDismiss]);

  const cfg = TYPE_STYLES[item.type] ?? TYPE_STYLES.info;
  const Icon = cfg.Icon;
  // A failure or a warning interrupts; a confirmation waits its turn.
  const isError = item.type === "error" || item.type === "warning";

  return (
    <div
      data-toast-id={item.id}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={`pointer-events-auto flex items-start gap-3 w-full rounded-xl border p-3.5 shadow-lg toast-animate toast-slide-in ${cfg.bg} ${cfg.border}`}
    >
      <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${cfg.iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 leading-snug">
        {item.title && (
          <h4 className={`text-sm font-semibold ${cfg.title}`}>{item.title}</h4>
        )}
        <p className={`text-sm ${item.title ? "mt-0.5" : ""} ${cfg.body}`}>{item.message}</p>
      </div>
      <button
        type="button"
        className="ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-900 dark:bg-slate-950/5 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
        onClick={onDismiss}
        aria-label={t("common.dismiss") ?? "Dismiss"}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export type ToastType = "success" | "error" | "info" | "warning";

export interface Toast {
  id: string;
  title?: string;
  message: string;
  type: ToastType;
  duration: number;
  dismissed?: boolean;
}

export interface ToastOptions {
  title?: string;
  type?: ToastType;
  duration?: number;
}

type Listener = (toast: Toast) => void;

const listeners = new Set<Listener>();
let id = 0;

const DEFAULT_DURATIONS: Record<ToastType, number> = {
  success: 4500,
  info: 4500,
  warning: 6500,
  error: 8500,
};

export function toast(message: string, options: ToastOptions = {}) {
  const type = options.type ?? "info";
  const t: Toast = {
    id: String(++id),
    message,
    type,
    duration: options.duration ?? DEFAULT_DURATIONS[type],
    ...(options.title ? { title: options.title } : {}),
  };
  listeners.forEach((fn) => fn(t));
  return t.id;
}

export function dismiss(id: string) {
  listeners.forEach((fn) =>
    fn({ id, message: "", type: "info", duration: 0, dismissed: true }),
  );
}

export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

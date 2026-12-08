export type ToastType = "success" | "error" | "info" | "warning";

export interface Toast {
  id: string;
  title?: string;
  message: string;
  type: ToastType;
  duration?: number;
}

export interface ToastOptions {
  title?: string;
  type?: ToastType;
  duration?: number;
}

type Listener = (toast: Toast) => void;

const listeners = new Set<Listener>();
const dismissListeners = new Set<(id: string) => void>();
let id = 0;

export function toast(message: string, options: ToastOptions = {}) {
  const t: Toast = {
    id: String(++id),
    message,
    type: options.type ?? "info",
    // Errors carry steps, so they stay up until a person closes them.
    // Only the caller can shorten that for a quick success or info note.
    duration: options.duration ?? (options.type === "error" ? 0 : 4000),
    ...(options.title ? { title: options.title } : {}),
  };
  listeners.forEach((fn) => fn(t));
  return t.id;
}

export function dismiss(id: string) {
  // Tell every subscriber that this id should disappear. This is a separate
  // channel: a dismissal is not a toast, so it must not arrive as one.
  dismissListeners.forEach((fn) => fn(id));
}

export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function subscribeDismiss(fn: (id: string) => void) {
  dismissListeners.add(fn);
  return () => dismissListeners.delete(fn);
}

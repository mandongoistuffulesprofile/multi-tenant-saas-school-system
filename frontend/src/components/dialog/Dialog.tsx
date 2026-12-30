import React, { ReactNode, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  className?: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

// Keyboard handling (focus in, Tab trap, Escape, focus back) is shared with the
// mobile drawers, so there is one implementation to fix when it is wrong.

export default function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  initialFocusRef,
  returnFocusRef,
}: DialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(open, panelRef, onClose, returnFocusRef, initialFocusRef);

  // Keep the page from scrolling behind the dialog. The trap must not own this:
  // the drawers lock the body themselves, and stacked dialogs restore it in order.
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-slate-950 dark:bg-slate-950/60 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-6 shadow-2xl focus:outline-none ${className ?? "max-w-md"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : "Dialog"}
      >
        <div className="mb-3 flex shrink-0 items-start justify-between gap-4">
          {title ? (
            <h2 id={titleId} className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {title}
            </h2>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:bg-slate-800 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">{children}</div>
      </div>
    </>
  );
}

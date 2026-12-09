import { RefObject, useEffect, useRef } from "react";

/** Controls a dialog or drawer can move focus to. */
export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function focusableIn(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    // Skip anything hidden, including a whole branch hidden by an ancestor.
    (el) => !el.closest('[hidden], [aria-hidden="true"]'),
  );
}

/**
 * Keyboard behaviour shared by the app's dialogs and the mobile drawers:
 * focus moves inside when it opens, Tab and Shift+Tab stay inside, Escape
 * closes it, and focus goes back to the control that opened it.
 *
 * The Escape handler is held in a ref, so an inline arrow from the caller does
 * not restart the effect on every render (which would steal focus back and
 * forth while the drawer is open).
 */
export function useFocusTrap(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  onEscape: () => void,
  returnFocusRef?: RefObject<HTMLElement | null>,
  /** Control to focus on open instead of the first one (e.g. a safe Cancel). */
  initialFocusRef?: RefObject<HTMLElement | null>,
) {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const timer = window.setTimeout(() => {
      const first = initialFocusRef?.current ?? focusableIn(panelRef.current)[0];
      first?.focus();
      // A disabled or detached first choice leaves focus on the page behind.
      // Fall back to the panel itself so the trap always starts inside.
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        escapeRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      const items = focusableIn(panel);
      if (!panel) return;
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = panel.contains(active);

      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
      const target = returnFocusRef?.current ?? previouslyFocused;
      if (target && document.contains(target)) target.focus();
    };
  }, [open, panelRef, returnFocusRef, initialFocusRef]);
}

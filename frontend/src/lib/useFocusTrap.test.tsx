import React, { act, useRef } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFocusTrap } from "./useFocusTrap";

// The hook is shared by dialogs and drawers, so its edge cases are checked here
// once instead of in every caller.
function Panel({
  open,
  onClose,
  initialFocusDisabled = false,
}: {
  open: boolean;
  onClose: () => void;
  initialFocusDisabled?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const disabledRef = useRef<HTMLButtonElement | null>(null);
  useFocusTrap(open, panelRef, onClose, undefined, initialFocusDisabled ? disabledRef : undefined);
  if (!open) return null;
  return (
    <div ref={panelRef} role="dialog" tabIndex={-1}>
      {initialFocusDisabled ? (
        <button type="button" ref={disabledRef} disabled>
          Cancel
        </button>
      ) : (
        <>
          <button type="button">First</button>
          <input type="hidden" name="csrf" />
          <button type="button">Last</button>
        </>
      )}
    </div>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(ui: React.ReactElement) {
  await act(async () => {
    root.render(ui);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("useFocusTrap", () => {
  it("focuses the first control and never lands on a hidden input", async () => {
    await render(<Panel open onClose={() => {}} />);

    const first = container.querySelector("button") as HTMLButtonElement;
    expect(document.activeElement).toBe(first);
    expect((document.activeElement as HTMLElement).tagName).not.toBe("INPUT");
  });

  it("falls back to the panel when the intended control is disabled", async () => {
    await render(<Panel open onClose={() => {}} initialFocusDisabled />);

    // A disabled Cancel (the loading state of ConfirmDialog) cannot take focus.
    // Leaving focus on the page would let Tab walk behind a modal dialog.
    const panel = container.querySelector('[role="dialog"]') as HTMLElement;
    expect(document.activeElement).toBe(panel);
  });

  it("does nothing while closed", async () => {
    await render(<Panel open={false} onClose={() => {}} />);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

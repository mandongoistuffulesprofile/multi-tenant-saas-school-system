import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toast, subscribeDismiss } from "../../lib/toast";
import { ToastProvider, useToast } from "./ToastProvider";

function Trigger() {
  const { toast: show } = useToast();
  return (
    <button
      type="button"
      onClick={() => {
        show("Saved", { type: "success" });
      }}
    >
      save
    </button>
  );
}

describe("ToastProvider", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders a toast and removes it when dismissed", async () => {
    await act(async () => {
      root.render(
        <ToastProvider>
          <Trigger />
        </ToastProvider>,
      );
    });

    act(() => {
      toast("Hello", { type: "success" });
    });
    expect(container.textContent).toContain("Hello");

    const dismissed: string[] = [];
    const off = subscribeDismiss((id) => dismissed.push(id));
    const target = container.querySelector("[data-toast-id]");
    expect(target).toBeTruthy();
    const id = target?.getAttribute("data-toast-id");

    act(() => {
      if (id) {
        document.querySelector(`[data-toast-id="${id}"] button`)?.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      }
    });

    expect(dismissed.length).toBe(1);
    expect(container.textContent).not.toContain("Hello");
    off();
  });
});

import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dismiss, toast } from "../../lib/toast";
import { ToastProvider } from "./ToastProvider";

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
    document.body.innerHTML = "";
  });

  const render = async () => {
    await act(async () => {
      root.render(
        <ToastProvider>
          <p>page</p>
        </ToastProvider>,
      );
    });
  };

  it("shows a toast and removes it when dismissed", async () => {
    await render();

    let id = "";
    act(() => {
      id = toast("Saved", { type: "success" });
    });
    expect(container.textContent).toContain("Saved");

    act(() => {
      dismiss(id);
    });
    expect(container.textContent).not.toContain("Saved");
  });

  it("announces failures and warnings as alerts, confirmations as status", async () => {
    await render();

    act(() => {
      toast("Saved", { type: "success" });
      toast("Could not save", { type: "error" });
      toast("Check this", { type: "warning" });
    });

    const cards = Array.from(container.querySelectorAll("[data-toast-id]"));
    expect(cards).toHaveLength(3);

    const roles = cards.map((node) => node.getAttribute("role"));
    // One status for the confirmation, two alerts for the interruption.
    expect(roles.filter((r) => r === "status")).toHaveLength(1);
    expect(roles.filter((r) => r === "alert")).toHaveLength(2);
  });

  it("keeps at most three toasts on screen", async () => {
    await render();

    act(() => {
      for (let i = 0; i < 5; i += 1) toast(`Note ${i}`, { type: "info" });
    });

    expect(container.querySelectorAll("[data-toast-id]")).toHaveLength(3);
    // The newest survives; the oldest drop away.
    expect(container.textContent).toContain("Note 4");
    expect(container.textContent).not.toContain("Note 0");
  });
});

import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Skeleton from "./Skeleton";

describe("Skeleton", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("stays hidden for the first 200 ms so a fast load does not flash", async () => {
    act(() => {
      root.render(<Skeleton rows={2} columns={2} />);
    });
    expect(container.innerHTML).toBe("");

    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(container.innerHTML).toBe("");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.textContent).toContain("Loading");
  });

  it("shows at once when the delay is zero", async () => {
    act(() => {
      root.render(<Skeleton rows={1} columns={1} delayMs={0} />);
    });
    expect(container.textContent).toContain("Loading");
  });

  it("announces itself as a status, not as content", async () => {
    act(() => {
      root.render(<Skeleton rows={1} columns={1} delayMs={0} />);
    });
    expect(container.querySelector('[role="status"]')).not.toBeNull();
  });
});

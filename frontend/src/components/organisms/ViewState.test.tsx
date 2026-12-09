import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ViewState from "./ViewState";

describe("ViewState", () => {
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

  it("keeps the rows visible and warns above them when the data is stale", async () => {
    act(() => {
      root.render(
        <ViewState state="content" stale>
          <p>Kitui Central</p>
        </ViewState>,
      );
    });

    expect(container.textContent).toContain("Kitui Central");
    const banner = container.querySelector('[role="status"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain("Showing saved data");
  });

  it("adds no banner when the data is current", async () => {
    act(() => {
      root.render(
        <ViewState state="content">
          <p>Kitui Central</p>
        </ViewState>,
      );
    });

    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toContain("Kitui Central");
  });

  it("offers a retry from the stale banner", async () => {
    let retried = 0;
    act(() => {
      root.render(
        <ViewState state="content" stale onRetry={() => { retried += 1; }}>
          <p>rows</p>
        </ViewState>,
      );
    });

    const button = container.querySelector("button");
    expect(button?.textContent).toContain("Refresh");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(retried).toBe(1);
  });

  it("keeps the forbidden state distinct from an empty list", async () => {
    act(() => {
      root.render(<ViewState state="forbidden" />);
    });
    expect(container.textContent).toContain("do not have access");
  });
});

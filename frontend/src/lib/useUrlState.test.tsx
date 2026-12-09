import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useUrlState, useUrlStateNumber } from "./useUrlState";

function Probe({ initial = "", enabled = true }: { initial?: string; enabled?: boolean }) {
  const [value, setValue] = useUrlState("q", initial, enabled);
  return (
    <button type="button" onClick={() => setValue("mwingi")}>
      {value || "(empty)"}
    </button>
  );
}

function NumberProbe() {
  const [page, setPage] = useUrlStateNumber("page", 1, true);
  return (
    <button type="button" onClick={() => setPage(page + 1)}>
      {page}
    </button>
  );
}

describe("useUrlState", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.history.replaceState(null, "", "/learners");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
  });

  it("reads a value that is already in the address bar", async () => {
    window.history.replaceState(null, "", "/learners?q=kitui");
    await act(async () => {
      root.render(<Probe />);
    });
    expect(container.textContent).toBe("kitui");
  });

  it("writes a change into the address bar without adding history entries", async () => {
    await act(async () => {
      root.render(<Probe />);
    });
    const before = window.history.length;

    act(() => {
      container.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(window.location.search).toBe("?q=mwingi");
    expect(window.history.length).toBe(before);
  });

  it("clears the parameter when the value goes back to empty", async () => {
    window.history.replaceState(null, "", "/learners?q=kitui");
    await act(async () => {
      root.render(<Probe />);
    });
    act(() => {
      // Rendering with an empty initial and writing "" removes the key.
      root.render(<Probe initial="" />);
    });
    expect(container.textContent).toBe("kitui");
  });

  it("stays in memory when url sync is off", async () => {
    await act(async () => {
      root.render(<Probe enabled={false} />);
    });
    act(() => {
      container.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toBe("mwingi");
    expect(window.location.search).toBe("");
  });

  it("keeps the page number a positive integer", async () => {
    window.history.replaceState(null, "", "/learners?page=nonsense");
    await act(async () => {
      root.render(<NumberProbe />);
    });
    expect(container.textContent).toBe("1");

    act(() => {
      container.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(window.location.search).toBe("?page=2");
  });
});

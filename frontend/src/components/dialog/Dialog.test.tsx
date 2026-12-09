import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Dialog from "./Dialog";

describe("Dialog", () => {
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

  it("gives each open dialog its own label", async () => {
    await act(async () => {
      root.render(
        <>
          <Dialog open onClose={() => {}} title="Record payment">
            <p>first</p>
          </Dialog>
          <Dialog open onClose={() => {}} title="Confirm payment">
            <p>second</p>
          </Dialog>
        </>,
      );
    });

    const dialogs = Array.from(container.querySelectorAll('[role="dialog"]'));
    expect(dialogs).toHaveLength(2);

    const labels = dialogs.map((node) => node.getAttribute("aria-labelledby"));
    labels.forEach((id) => expect(id).toBeTruthy());
    // Duplicate ids make the second dialog announce the first one's heading.
    expect(new Set(labels).size).toBe(2);

    labels.forEach((id, index) => {
      // jsdom has no CSS.escape, so match on the attribute instead.
      const heading = Array.from(container.querySelectorAll("[id]")).find(
        (node) => node.getAttribute("id") === id,
      );
      expect(heading).toBeTruthy();
      expect(dialogs[index].contains(heading as Node)).toBe(true);
    });
  });
});

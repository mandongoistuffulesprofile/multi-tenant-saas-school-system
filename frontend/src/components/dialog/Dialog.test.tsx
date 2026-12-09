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

  it("moves focus in, traps Tab and returns focus on close", async () => {
    const opener = React.createRef<HTMLButtonElement>();

    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button type="button" ref={opener} onClick={() => setOpen(true)}>
            Open
          </button>
          <Dialog
            open={open}
            onClose={() => setOpen(false)}
            title="Record payment"
            returnFocusRef={opener}
          >
            <button type="button">First</button>
            <button type="button">Last</button>
          </Dialog>
        </>
      );
    }

    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      opener.current!.click();
    });
    // Focus moves on the next tick, as it does in the browser.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    // The close control is the first focusable in the panel, as before.
    const buttons = Array.from(
      container.querySelectorAll("[role=dialog] button"),
    ) as HTMLButtonElement[];
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    expect(first.getAttribute("aria-label")).toBe("Close dialog");
    expect(last.textContent).toBe("Last");
    expect(document.activeElement).toBe(first);

    last.focus();
    await act(async () => {
      last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    });
    expect(document.activeElement).toBe(first);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener.current);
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

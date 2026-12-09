import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConfirmDialog from "./ConfirmDialog";

describe("ConfirmDialog", () => {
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

  const render = async (ui: React.ReactElement) => {
    await act(async () => {
      root.render(ui);
    });
  };

  const button = (label: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent || "").trim() === label,
    ) as HTMLButtonElement | undefined;

  it("shows the before and after values of a money change", async () => {
    await render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        title="Change the term fee"
        description="This changes what every learner is billed."
        tier={3}
        diff={[{ label: "Term 1 fee", before: "KES 12,000", after: "KES 14,500" }]}
      />,
    );

    const text = document.body.textContent || "";
    expect(text).toContain("Before and after");
    expect(text).toContain("KES 12,000");
    expect(text).toContain("KES 14,500");
  });

  it("blocks a tier-3 action until the safety word is typed", async () => {
    const onConfirm = vi.fn();
    await render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={onConfirm}
        title="Suspend the school"
        description="Learners lose access at once."
        tier={3}
        requireTypedMatch="SUSPEND"
      />,
    );

    const confirm = button("Confirm")!;
    expect(confirm.disabled).toBe(true);

    const input = document.querySelector<HTMLInputElement>('input[placeholder="SUSPEND"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "SUSPEND");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(button("Confirm")!.disabled).toBe(false);
    act(() => {
      button("Confirm")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onConfirm).toHaveBeenCalled();
  });

  it("does not ask for a word on a routine confirm", async () => {
    await render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        title="Save the note"
        description="The note is added to the record."
        tier={1}
        requireTypedMatch="NOTE"
      />,
    );
    expect(document.querySelector('input[placeholder="NOTE"]')).toBeNull();
    expect(button("Confirm")!.disabled).toBe(false);
  });
});

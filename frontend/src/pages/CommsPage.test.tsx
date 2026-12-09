import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Deleting a message template cannot be undone: every staff member loses it from
// the picker. The desk therefore asks the operator to type DELETE, the same way
// it guards other irreversible actions.
const harness = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    get: harness.get,
    post: harness.post,
    put: harness.put,
    delete: harness.delete,
  },
}));

vi.mock("../lib/authStore", () => ({
  useAuthStore: () => ({ tenantId: "t-1" }),
}));

vi.mock("../lib/customizations", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("../lib/customizations");
  return {
    ...actual,
    useCustomizationsStore: (selector: (s: unknown) => unknown) =>
      selector({ data: { school_preferences: { default_sms_sender: "SHULEYETU" } }, load: vi.fn() }),
  };
});

vi.mock("../components/toast/ToastProvider", () => ({
  useToast: () => ({ toast: harness.toast }),
}));

import "../i18n";
import CommsPage from "./CommsPage";

const TEMPLATE = {
  template_id: "tpl-1",
  tenant_id: "t-1",
  template_name: "Fee reminder",
  channel: "SMS",
  subject: null,
  body_text: "Dear parent, fees are due.",
  body_html: null,
  is_active: true,
  is_default: false,
  created_by: null,
  created_at: "2026-11-01T09:00:00Z",
  updated_at: "2026-11-01T09:00:00Z",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.get.mockReset();
  harness.delete.mockReset();
  harness.toast.mockReset();
  harness.delete.mockResolvedValue({ data: {} });
  harness.get.mockImplementation((url: string) => {
    if (url === "/comms/templates") return Promise.resolve({ data: [TEMPLATE] });
    return Promise.resolve({ data: [] });
  });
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

async function render() {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CommsPage />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function buttonByText(scope: ParentNode, label: string): HTMLButtonElement {
  const button = Array.from(scope.querySelectorAll("button")).find((b) =>
    (b.textContent || "").includes(label),
  );
  expect(button, `no button containing "${label}"`).toBeTruthy();
  return button as HTMLButtonElement;
}

describe("deleting a message template", () => {
  it("requires the word DELETE before the template is removed", async () => {
    await render();

    await act(async () => {
      buttonByText(container, "Templates").click();
    });
    await act(async () => {
      buttonByText(container, "Delete").click();
    });

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Delete template "Fee reminder"');

    const confirm = buttonByText(dialog, "Delete Template");
    expect(confirm.disabled).toBe(true);

    const word = dialog.querySelector('input[placeholder="DELETE"]') as HTMLInputElement;
    expect(word).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(word, "DELETE");
      word.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(confirm.disabled).toBe(false);
    await act(async () => {
      confirm.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(harness.delete).toHaveBeenCalledWith("/comms/templates/tpl-1");
  });

  it("keeps the confirm button disabled for a near miss", async () => {
    await render();

    await act(async () => {
      buttonByText(container, "Templates").click();
    });
    await act(async () => {
      buttonByText(container, "Delete").click();
    });

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    const word = dialog.querySelector('input[placeholder="DELETE"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(word, "delete");
      word.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(buttonByText(dialog, "Delete Template").disabled).toBe(true);

    await act(async () => {
      buttonByText(dialog, "Delete Template").click();
    });
    expect(harness.delete).not.toHaveBeenCalled();
  });
});

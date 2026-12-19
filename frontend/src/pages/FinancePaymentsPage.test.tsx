import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Two clerks can record a payment for the same learner at the same moment. When
// the backend refuses the second one with 409 INVOICE_BUSY nothing was committed,
// so the form has to say "try again" and repeat exactly what was typed — a generic
// "failed to record payment" would send the bursar hunting for a receipt that was
// never written, and retyping invites a different amount.
const harness = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: { get: harness.get, post: harness.post, put: vi.fn() },
}));

vi.mock("../components/toast/ToastProvider", () => ({
  useToast: () => ({ toast: harness.toast }),
}));

// The desk runs in Kiswahili by default, so the mock resolves the keys this page
// renders the way the real locale file does; a key it does not know falls back to
// the English defaultValue, which is what the assertion would then trip on.
const SWAHILI: Record<string, string> = {
  "finance.payments.invoice_busy":
    "Malipo mengine yanawekwa kwenye ankara hii kwa sasa. Jaribu tena baada ya muda mfupi.",
  "finance.payments.retry": "Jaribu tena",
  "finance.payments.dismiss": "Ondoa",
  "finance.payments.recorded": "Malipo yamerekodiwa",
  "finance.payments.record": "Rekodi Malipo",
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => SWAHILI[key] ?? opts?.defaultValue ?? key,
  }),
}));

import FinancePaymentsPage from "./FinancePaymentsPage";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.get.mockReset();
  harness.post.mockReset();
  harness.toast.mockReset();
  harness.get.mockImplementation((url: string) => {
    if (url === "/finance/payments") return Promise.resolve({ data: [] });
    if (url === "/learners") {
      return Promise.resolve({
        data: [{ learner_id: "learner-1", first_name: "Amina", last_name: "Wanjiru", admission_number: "ADM-1" }],
      });
    }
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
        <FinancePaymentsPage />
      </MemoryRouter>,
    );
  });
}

function buttonByText(label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll("button")).find((b) =>
    (b.textContent || "").includes(label),
  );
  expect(button, `no button containing "${label}"`).toBeTruthy();
  return button as HTMLButtonElement;
}

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

async function fillAndSubmit(amount: string) {
  await act(async () => {
    buttonByText("Rekodi Malipo").click();
  });
  const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog).not.toBeNull();

  await act(async () => {
    setValue(dialog.querySelector("select") as HTMLSelectElement, "learner-1");
    setValue(dialog.querySelector('input[type="number"]') as HTMLInputElement, amount);
  });
  await act(async () => {
    (dialog.querySelector("form") as HTMLFormElement).requestSubmit();
  });
  return dialog;
}

const PAYMENTS = [
  {
    payment_id: "p-1",
    payment_reference: "QHK-1",
    learner_id: "learner-1",
    source: "CASH",
    amount: 2500,
    status: "POSTED",
  },
  {
    payment_id: "p-2",
    payment_reference: "QHK-2",
    learner_id: "learner-2",
    source: "MPESA",
    amount: 1200,
    status: "POSTED",
  },
];

function withPayments(rows: unknown[]) {
  harness.get.mockImplementation((url: string, config?: { params?: { q?: string } }) => {
    if (url === "/finance/payments") {
      // The list endpoint searches on the server, so a query that matches no
      // receipt comes back as an empty page rather than filtered rows.
      if (config?.params?.q) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: rows });
    }
    if (url === "/learners") {
      return Promise.resolve({
        data: [
          { learner_id: "learner-1", first_name: "Amina", last_name: "Wanjiru", admission_number: "ADM-1" },
          { learner_id: "learner-2", first_name: "Baraka", last_name: "Otieno", admission_number: "ADM-2" },
        ],
      });
    }
    return Promise.resolve({ data: [] });
  });
}

async function renderLoaded() {
  await render();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("payments table", () => {
  it("says an untouched register is waiting for its first payment", async () => {
    await renderLoaded();
    expect(container.textContent).toContain("No payments found");
    expect(container.textContent).toContain("Nothing has been added yet");
  });

  it("says nothing matched when a search hides every receipt", async () => {
    withPayments(PAYMENTS);
    await renderLoaded();

    const search = container.querySelector('input[type="search"]') as HTMLInputElement;
    expect(search).not.toBeNull();
    await act(async () => {
      setValue(search, "no-such-receipt");
    });

    expect(container.textContent).toContain("No records match");
    expect(container.textContent).not.toContain("Nothing has been added yet");
  });

  it("exports only the receipts the bursar ticked", async () => {
    withPayments(PAYMENTS);
    await renderLoaded();

    // Nothing is selected yet, so there is nothing to export.
    expect(container.textContent).not.toContain("Export selected");

    const tick = container.querySelector('input[aria-label="Select row p-1"]') as HTMLInputElement;
    expect(tick).not.toBeNull();
    await act(async () => {
      tick.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent).toContain("1 selected");

    const create = vi.fn((_blob: Blob) => "blob:payments");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await act(async () => {
      buttonByText("Export selected").click();
    });

    expect(click).toHaveBeenCalledTimes(1);
    const blob = create.mock.calls[0][0];
    const csv = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    expect(csv).toContain("QHK-1");
    expect(csv).toContain("Amina Wanjiru");
    // The unticked receipt stays out of the export.
    expect(csv).not.toContain("QHK-2");
  });
});

describe("payment recording under contention", () => {
  it("keeps the typed payment and offers a retry when the invoice is busy", async () => {
    harness.post.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          code: "INVOICE_BUSY",
          message: "Another payment is being applied to this invoice. Try again in a moment.",
        },
      },
    });

    await render();
    const dialog = await fillAndSubmit("2500");

    // The refusal is explained in place, in Swahili like the rest of the desk,
    // rather than echoing the backend's English message.
    expect(dialog.textContent || "").toContain(
      "Malipo mengine yanawekwa kwenye ankara hii kwa sasa. Jaribu tena baada ya muda mfupi.",
    );
    expect(dialog.textContent || "").not.toContain("Another payment is being applied");
    expect(harness.toast).not.toHaveBeenCalled();
    // The dialog stayed open with what the clerk typed.
    expect((dialog.querySelector('input[type="number"]') as HTMLInputElement).value).toBe("2500");
    expect((dialog.querySelector("select") as HTMLSelectElement).value).toBe("learner-1");
    expect(harness.post).toHaveBeenCalledTimes(1);

    // Retrying sends the same payment again and succeeds.
    harness.post.mockResolvedValueOnce({ data: { payment_id: "pay-1", allocated_amount: 2500 } });
    await act(async () => {
      buttonByText("Jaribu tena").click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(harness.post).toHaveBeenCalledTimes(2);
    expect(harness.post.mock.calls[1][1]).toMatchObject({
      learner_id: "learner-1",
      amount: 2500,
      source: "CASH",
    });
    expect(harness.toast).toHaveBeenCalledWith("Malipo yamerekodiwa", { type: "success" });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("still reports an ordinary failure as an error", async () => {
    harness.post.mockRejectedValueOnce({
      response: { status: 500, data: { code: "DB_ERROR", message: "insert failed" } },
    });

    await render();
    const dialog = await fillAndSubmit("2500");

    expect(dialog.textContent || "").not.toContain("Jaribu tena");
    expect(harness.toast).toHaveBeenCalledWith("insert failed", { type: "error" });
  });
});

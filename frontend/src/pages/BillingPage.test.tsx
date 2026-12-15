import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("../lib/api", () => ({ api: { get: harness.get } }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
  }),
}));

import BillingPage from "./BillingPage";

const BILLING = {
  has_subscription: true,
  plan: {
    plan_code: "STANDARD",
    name: "Standard Plan",
    currency: "KES",
    price_monthly: 5000,
    price_yearly: 50000,
  },
  status: "ACTIVE",
  billing_cycle: "YEARLY",
  due_date: "2026-07-01T12:00:00Z",
  days_left: 16,
  overdue: false,
  auto_renew: true,
  amount_due: 50000,
  currency: "KES",
  renewal_contact: { email: "renewals@example.test", phone: "+254700000000" },
  invoices: [
    {
      invoice_id: "inv-1",
      invoice_number: "PLAT-T1-20260601",
      amount: 50000,
      currency: "KES",
      status: "SENT",
      issue_date: "2026-06-01",
      due_date: "2026-07-01",
    },
  ],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.get.mockReset();
  harness.get.mockResolvedValue({ data: BILLING });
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

async function renderPage() {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <BillingPage />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("school billing page", () => {
  it("shows the plan, due date, renewal contact and invoices", async () => {
    await renderPage();

    expect(harness.get).toHaveBeenCalledWith("/school/billing");
    const text = container.textContent || "";
    expect(text).toContain("Standard Plan");
    expect(text).toContain("KES 50,000.00");
    expect(text).toContain("per year");
    expect(text).toContain(new Date(BILLING.due_date).toLocaleDateString());
    expect(text).toContain("16 day(s) left");
    expect(text).toContain("PLAT-T1-20260601");

    // The renewal contact is shown as usable contact links.
    expect(text).toContain("renewals@example.test");
    expect(text).toContain("+254700000000");
    const links = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(links).toContain("mailto:renewals@example.test");
    expect(links).toContain("tel:+254700000000");
  });

  it("falls back to a plain contact note when no contact is configured", async () => {
    harness.get.mockResolvedValue({
      data: { ...BILLING, renewal_contact: {} },
    });
    await renderPage();

    expect(container.textContent || "").toContain("Contact your Skulapp account manager.");
  });
});

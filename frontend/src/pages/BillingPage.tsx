import React, { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatMoney } from "../lib/money";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import ViewState from "../components/organisms/ViewState";
import DataTable from "../components/organisms/DataTable";

type BillingInvoice = {
  invoice_id: string;
  invoice_number: string;
  amount: number | string;
  currency: string;
  status: string;
  issue_date?: string;
  due_date?: string;
  paid_at?: string;
};

type SchoolBilling = {
  has_subscription: boolean;
  plan: { plan_code: string; name: string; currency: string; price_termly: number; price_monthly: number; price_yearly: number } | null;
  status: string;
  billing_cycle: string;
  due_date?: string;
  days_left: number | null;
  overdue: boolean;
  auto_renew: boolean;
  amount_due: number | string;
  currency: string;
  renewal_contact: { email?: string; phone?: string };
  invoices: BillingInvoice[];
};

function showDate(value?: string): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value.slice(0, 10) : parsed.toLocaleDateString();
}

function showMoney(amount: number | string | undefined, currency: string): string {
  return `${currency || "KES"} ${formatMoney(amount ?? 0)}`;
}

function statusBadge(status: string) {
  if (status === "ACTIVE") return <Badge variant="success">Active</Badge>;
  if (status === "PAST_DUE") return <Badge variant="warning">Past due</Badge>;
  if (status === "SUSPENDED") return <Badge variant="danger">Suspended</Badge>;
  if (status === "CANCELLED") return <Badge variant="default">Cancelled</Badge>;
  return <Badge variant="default">{status || "No plan"}</Badge>;
}

/**
 * Read-only billing view for a school. The platform sets the plan, the due date
 * and the status; this page only reports them, so a school can see what it owes
 * and when, without any control that would let it change its own licence.
 */
export default function BillingPage() {
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [billing, setBilling] = useState<SchoolBilling | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await api.get<SchoolBilling>("/school/billing");
      setBilling(res.data);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error" || !billing) {
    return (
      <ViewState state="error" message="Unable to load your billing details." onRetry={() => void load()} />
    );
  }

  const cycle =
    billing.billing_cycle === "YEARLY"
      ? "per year"
      : billing.billing_cycle === "TERM"
        ? "per term"
        : "per month";
  const needsAttention = billing.overdue || billing.status !== "ACTIVE";

  return (
    <div className="p-4 space-y-6">
      <div>
        <h1 className="text-display font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">Billing</h1>
        <p className="text-caption mt-1">
          Your plan, the amount due and when it is due. This page is read only; the Skulapp team sets these
          details.
        </p>
      </div>

      {needsAttention && (
        <div role="alert" className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-300">
          <p className="font-semibold">
            {billing.overdue ? "Your payment is overdue." : "Your subscription is not active."}
          </p>
          <p className="mt-1">
            Access is paused when the due date passes. Contact your renewal contact below to renew, then ask the
            platform team to mark the invoice as paid.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-caption text-slate-500 dark:text-slate-400">Plan</p>
          <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{billing.plan?.name || "No plan"}</p>
          <p className="text-caption text-slate-500 dark:text-slate-400">{billing.plan?.plan_code || ""}</p>
        </Card>
        <Card className="p-4">
          <p className="text-caption text-slate-500 dark:text-slate-400">Status</p>
          <div className="mt-2">{statusBadge(billing.status)}</div>
          <p className="mt-1 text-caption text-slate-500 dark:text-slate-400">
            {billing.auto_renew ? "Renews automatically" : "Renewal is manual"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-caption text-slate-500 dark:text-slate-400">Due date</p>
          <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{showDate(billing.due_date)}</p>
          <p className="text-caption text-slate-500 dark:text-slate-400">
            {billing.days_left === null
              ? "No due date set"
              : billing.days_left >= 0
                ? `${billing.days_left} day(s) left`
                : `${Math.abs(billing.days_left)} day(s) overdue`}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-caption text-slate-500 dark:text-slate-400">Amount due</p>
          <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
            {showMoney(billing.amount_due, billing.currency)}
          </p>
          <p className="text-caption text-slate-500 dark:text-slate-400">{cycle}</p>
        </Card>
      </div>

      <Card className="p-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Renewal contact</h2>
        <p className="text-caption mt-1">Contact this team to renew your plan or ask about an invoice.</p>
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50">
          {billing.renewal_contact?.email && (
            <a className="font-medium text-brand-700 underline" href={`mailto:${billing.renewal_contact.email}`}>
              {billing.renewal_contact.email}
            </a>
          )}
          {billing.renewal_contact?.phone && (
            <a className="font-medium text-brand-700 underline" href={`tel:${billing.renewal_contact.phone}`}>
              {billing.renewal_contact.phone}
            </a>
          )}
          {!billing.renewal_contact?.email && !billing.renewal_contact?.phone && (
            <span>Contact your Skulapp account manager.</span>
          )}
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Invoices</h2>
        <p className="text-caption mt-1">Invoices Skulapp has issued to your school.</p>
        <div className="mt-4">
          <DataTable
            data={billing.invoices}
            columns={[
              { key: "invoice_number", header: "Invoice" },
              {
                key: "amount",
                header: "Amount",
                render: (row: BillingInvoice) => showMoney(row.amount, row.currency),
              },
              {
                key: "status",
                header: "Status",
                render: (row: BillingInvoice) => (
                  <Badge variant={row.status === "PAID" ? "success" : "warning"}>{row.status}</Badge>
                ),
              },
              {
                key: "issue_date",
                header: "Issued",
                render: (row: BillingInvoice) => showDate(row.issue_date),
              },
              {
                key: "due_date",
                header: "Due",
                render: (row: BillingInvoice) => showDate(row.due_date),
              },
              {
                key: "paid_at",
                header: "Paid",
                render: (row: BillingInvoice) => showDate(row.paid_at),
              },
            ]}
            emptyMessage="No invoices yet."
            keyField="invoice_id"
          />
        </div>
      </Card>
    </div>
  );
}

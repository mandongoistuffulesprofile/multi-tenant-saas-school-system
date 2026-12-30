import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { schoolHost } from "../../lib/platformDomain";
import {
  formatKESCompact,
  formatShortDate,
  isPlatformInternalTenant,
  platformStatusLabel,
  platformStatusTone,
  sumTermlyRevenue,
} from "../../lib/platform";
import { useToast } from "../../components/toast/ToastProvider";
import Card, { KPIStatCard, KPIStrip } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import Dialog from "../../components/dialog/Dialog";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import { FormField } from "../../components/molecules/FormField";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { Plan, PlatformInvoice, Subscription, Tenant } from "../../lib/types";

type PlanForm = {
  plan_code: string;
  name: string;
  description: string;
  price_termly: string;
  price_monthly: string;
  price_yearly: string;
  max_learners: string;
  max_staff: string;
  features: string;
  is_active: boolean;
};

function planFeaturesToText(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean).join(", ");
    if (parsed && typeof parsed === "object") {
      return Object.entries(parsed as Record<string, unknown>)
        .filter(([, value]) => value !== false && value != null)
        .map(([key]) => key)
        .join(", ");
    }
  } catch {
    return raw;
  }
  return "";
}

function planFeaturesFromText(text: string): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const part of text.split(/[,\n]/)) {
    const key = part.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (key) out[key] = true;
  }
  return out;
}

function emptyPlanForm(): PlanForm {
  return {
    plan_code: "",
    name: "",
    description: "",
    price_termly: "",
    price_monthly: "",
    price_yearly: "",
    max_learners: "0",
    max_staff: "0",
    features: "",
    is_active: true,
  };
}

export default function SubscriptionsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const [editing, setEditing] = useState<Subscription | null>(null);
  const [editForm, setEditForm] = useState({ plan_id: "", status: "ACTIVE", auto_renew: true });
  const [saving, setSaving] = useState(false);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [confirmBilling, setConfirmBilling] = useState<{
    action: "bill" | "pay";
    row: Subscription & { school_name?: string; plan_name?: string; plan_price?: number };
  } | null>(null);
  const [billingBusy, setBillingBusy] = useState<string | null>(null);
  const [reminding, setReminding] = useState(false);
  const [confirmReminders, setConfirmReminders] = useState(false);
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [confirmInvoice, setConfirmInvoice] = useState<PlatformInvoice | null>(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [planManagerOpen, setPlanManagerOpen] = useState(false);
  const [allPlans, setAllPlans] = useState<Plan[]>([]);
  const [planEditingId, setPlanEditingId] = useState<string | null>(null);
  const [planForm, setPlanForm] = useState<PlanForm>(emptyPlanForm);
  const [planSaving, setPlanSaving] = useState(false);
  const [planError, setPlanError] = useState("");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [sRes, pRes, tRes, iRes] = await Promise.all([
        api.get("/platform/subscriptions"),
        api.get("/platform/plans"),
        api.get("/platform/tenants"),
        api.get("/platform/invoices"),
      ]);
      setSubs(Array.isArray(sRes.data) ? sRes.data : []);
      setPlans(Array.isArray(pRes.data) ? pRes.data : []);
      setTenants(Array.isArray(tRes.data) ? tRes.data : []);
      setInvoices(Array.isArray(iRes.data) ? iRes.data : []);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  const loadAllPlans = useCallback(async () => {
    const res = await api.get("/platform/plans", { params: { include_inactive: true } });
    setAllPlans(Array.isArray(res.data) ? res.data : []);
  }, []);

  const openPlanManager = async () => {
    setPlanError("");
    setPlanEditingId(null);
    setPlanForm(emptyPlanForm());
    setPlanManagerOpen(true);
    try {
      await loadAllPlans();
    } catch {
      setPlanError("Could not load the plan catalogue.");
    }
  };

  const startEditPlan = (plan: Plan) => {
    setPlanError("");
    setPlanEditingId(plan.plan_id);
    setPlanForm({
      plan_code: plan.plan_code || "",
      name: plan.name || "",
      description: plan.description || "",
      price_termly: String(plan.price_termly ?? ""),
      price_monthly: String(plan.price_monthly ?? ""),
      price_yearly: String(plan.price_yearly ?? ""),
      max_learners: String(plan.max_learners ?? 0),
      max_staff: String(plan.max_staff ?? 0),
      features: planFeaturesToText(plan.features),
      is_active: plan.is_active !== false,
    });
  };

  const savePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanError("");
    const code = planForm.plan_code.trim().toUpperCase();
    const name = planForm.name.trim();
    if (!planEditingId && !code) {
      setPlanError("Enter a plan code.");
      return;
    }
    if (!name) {
      setPlanError("Enter a plan name.");
      return;
    }
    const payload = {
      ...(planEditingId ? {} : { plan_code: code }),
      name,
      description: planForm.description.trim(),
      price_termly: Number(planForm.price_termly) || 0,
      price_monthly: Number(planForm.price_monthly) || 0,
      price_yearly: Number(planForm.price_yearly) || 0,
      max_learners: Math.max(0, Math.floor(Number(planForm.max_learners) || 0)),
      max_staff: Math.max(0, Math.floor(Number(planForm.max_staff) || 0)),
      features: planFeaturesFromText(planForm.features),
      is_active: planForm.is_active,
    };
    setPlanSaving(true);
    try {
      if (planEditingId) {
        await api.patch(`/platform/plans/${planEditingId}`, payload);
      } else {
        await api.post("/platform/plans", payload);
      }
      toast(planEditingId ? `Plan ${name} updated.` : `Plan ${name} created.`, {
        title: "Plan saved",
        type: "success",
      });
      setPlanEditingId(null);
      setPlanForm(emptyPlanForm());
      await Promise.all([loadAllPlans(), load()]);
    } catch (err: unknown) {
      setPlanError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Could not save the plan.",
      );
    } finally {
      setPlanSaving(false);
    }
  };

  const markInvoicePaid = async () => {
    if (!confirmInvoice) return;
    setInvoiceBusy(true);
    try {
      const res = await api.post(`/platform/invoices/${confirmInvoice.invoice_id}/mark-paid`);
      toast(
        `Invoice ${confirmInvoice.invoice_number} marked paid${res.data?.renewal_applied ? "; the subscription period was extended." : "."}`,
        { title: "Invoice paid", type: "success" },
      );
      setConfirmInvoice(null);
      await load();
    } catch (err: unknown) {
      toast(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Could not mark the invoice paid.",
        { type: "error" },
      );
    } finally {
      setInvoiceBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const openManage = (row: Subscription) => {
    setEditing(row);
    setEditForm({
      plan_id: row.plan_id,
      status: row.status,
      auto_renew: Boolean(row.auto_renew),
    });
    setConfirmSuspend(false);
  };

  const applySave = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await api.patch(`/platform/subscriptions/${editing.subscription_id}`, editForm);
      const school = tenants.find((item) => item.tenant_id === editing.tenant_id);
      toast(`Updated subscription plan and billing status for ${school?.school_name || editing.tenant_id}.`, {
        title: "Subscription updated",
        type: "success",
      });
      setEditing(null);
      setConfirmSuspend(false);
      await load();
    } catch {
      toast("Failed to update subscription.", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  // Bills one school for its current plan. The server uses the plan price and
  // sets the due date 14 days out unless the platform later edits it.
  const billNow = async (row: Subscription) => {
    setBillingBusy(`bill:${row.subscription_id}`);
    try {
      const res = await api.post("/platform/invoices", { tenant_id: row.tenant_id });
      toast(`Invoice ${res.data?.invoice_number || ""} issued for ${row.school_name || row.tenant_id}.`, {
        title: "Invoice issued",
        type: "success",
      });
      await load();
    } catch (err: unknown) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not issue the invoice.", { type: "error" });
    } finally {
      setBillingBusy(null);
    }
  };

  // Records the payment and moves the due date one cycle forward.
  const markPaid = async (row: Subscription) => {
    setBillingBusy(`pay:${row.subscription_id}`);
    try {
      const res = await api.post(`/platform/subscriptions/${row.subscription_id}/mark-paid`);
      const when = res.data?.ends_at ? new Date(res.data.ends_at).toLocaleDateString() : "";
      toast(
        `${row.school_name || row.tenant_id} is paid up${when ? ` until ${when}` : ""}.`,
        { title: "Payment recorded", type: "success" },
      );
      await load();
    } catch (err: unknown) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not record the payment.", { type: "error" });
    } finally {
      setBillingBusy(null);
    }
  };

  // Emails the school administrators of every invoice past its due date.
  const sendReminders = async () => {
    setReminding(true);
    try {
      const res = await api.post("/platform/billing/reminders");
      const sent = Number(res.data?.sent ?? 0);
      const skipped = Number(res.data?.skipped ?? 0);
      const failed = Number(res.data?.failed ?? 0);
      toast(
        `${sent} reminder(s) sent, ${skipped} skipped, ${failed} failed.`,
        { title: "Overdue reminders", type: failed > 0 ? "warning" : "success" },
      );
    } catch (err: unknown) {
      toast((err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not send the reminders.", { type: "error" });
    } finally {
      setReminding(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editForm.status === "SUSPENDED" || editForm.status === "CANCELLED") {
      setConfirmSuspend(true);
      return;
    }
    void applySave();
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Unable to load platform subscriptions."
        onRetry={() => void load()}
      />
    );
  }

  const internalTenantIds = new Set(
    tenants.filter((item) => isPlatformInternalTenant(item)).map((item) => item.tenant_id),
  );
  const visibleSubs = subs.filter((s) => !internalTenantIds.has(s.tenant_id));
  const termlyRevenue = sumTermlyRevenue(visibleSubs, plans, internalTenantIds);

  const enrichedSubs = visibleSubs.map((s) => {
    const school = tenants.find((ten) => ten.tenant_id === s.tenant_id);
    const plan = plans.find((p) => p.plan_id === s.plan_id);
    return {
      ...s,
      school_name: s.school_name || school?.school_name || s.tenant_id,
      subdomain: s.subdomain || school?.subdomain || "",
      plan_name: plan?.name || s.plan_id,
      plan_price: Number(plan?.price_termly ?? 0),
    };
  });

  const countByStatus = (st: string) =>
    st === "ALL" ? enrichedSubs.length : enrichedSubs.filter((r) => r.status === st).length;

  const filteredSubs = enrichedSubs.filter((row) => {
    const matchesSearch =
      !search.trim() ||
      row.school_name.toLowerCase().includes(search.toLowerCase()) ||
      row.subdomain.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === "ALL" || row.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">{t("saas.subscriptions")}</h1>
          <p className="text-caption mt-1">Manage school billing tiers, renewal preferences, and overdue plans.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void openPlanManager()}>
            Manage plans
          </Button>
          <Button
            variant="secondary"
            onClick={() => setConfirmReminders(true)}
            loading={reminding}
            disabled={visibleSubs.every((s) => s.status !== "PAST_DUE") && !reminding}
          >
            Send overdue reminders
          </Button>
        </div>
      </div>

      <KPIStrip columns={4}>
        <KPIStatCard
          bare
          title={t("saas.total_plans", { defaultValue: "Total plans" })}
          value={plans.length}
          footnote={`${visibleSubs.length} subscribed school${visibleSubs.length === 1 ? "" : "s"}`}
        />
        <KPIStatCard
          bare
          title={t("saas.active_subs", { defaultValue: "Active subscriptions" })}
          value={visibleSubs.filter((s) => s.status === "ACTIVE").length}
          tone={
            visibleSubs.length > 0 && visibleSubs.every((s) => s.status === "ACTIVE")
              ? "success"
              : "default"
          }
          progress={
            visibleSubs.length > 0
              ? Math.round((visibleSubs.filter((s) => s.status === "ACTIVE").length / visibleSubs.length) * 100)
              : null
          }
          footnote={`of ${visibleSubs.length} total`}
        />
        <KPIStatCard
          bare
          title="Termly revenue"
          value={formatKESCompact(termlyRevenue)}
          subtitle="/term"
          footnote="Active & past-due plans"
        />
        <KPIStatCard
          bare
          title={t("saas.arrears", { defaultValue: "Past due" })}
          value={visibleSubs.filter((s) => s.status === "PAST_DUE").length}
          tone={visibleSubs.some((s) => s.status === "PAST_DUE") ? "warning" : "success"}
          trend={(() => {
            const overdue = visibleSubs.filter((s) => s.status === "PAST_DUE").length;
            return overdue > 0
              ? { label: "overdue", value: overdue, positive: false }
              : { label: "current", value: "All", positive: true, direction: "flat" };
          })()}
        />
      </KPIStrip>

      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <input
            type="search"
            className="input-field max-w-xs"
            placeholder="Search by school or subdomain…"
            aria-label="Search subscriptions"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="segmented-control flex-wrap" role="group" aria-label="Filter subscriptions by status">
            {(["ALL", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`segmented-tab ${
                  statusFilter === st ? "segmented-tab-active" : "segmented-tab-idle"
                }`}
              >
                {st === "ALL" ? `All (${countByStatus(st)})` : `${platformStatusLabel(st)} (${countByStatus(st)})`}
              </button>
            ))}
          </div>
        </div>

        <DataTable
          embedded
          pageSize={25}
          data={filteredSubs}
          columns={[
            {
              key: "school_name",
              header: "School",
              render: (row: Subscription) => (
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 block">{row.school_name}</span>
                  {row.subdomain && <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">{schoolHost(row.subdomain)}</span>}
                </div>
              ),
            },
            { key: "plan_name", header: t("saas.plan") },
            {
              key: "status",
              header: t("status"),
              render: (row: Subscription) => (
                <Badge variant={platformStatusTone(row.status)}>
                  {platformStatusLabel(row.status)}
                </Badge>
              ),
            },
            {
              key: "started_at",
              header: t("saas.started_at"),
              render: (row: Subscription) => formatShortDate(row.started_at),
            },
            {
              key: "ends_at",
              header: "End date",
              render: (row: Subscription) => formatShortDate(row.ends_at),
            },
            {
              key: "ends_at_source",
              header: "End date from",
              render: (row: Subscription) => {
                if (!row.ends_at) return "—";
                const labels: Record<string, string> = {
                  ACTIVATION: "Activation",
                  RENEWAL: "Renewal",
                  INITIAL: "Initial period",
                };
                return labels[row.ends_at_source ?? ""] || "Not recorded";
              },
            },
            {
              key: "auto_renew",
              header: t("saas.auto_renew"),
              render: (row: Subscription) => (row.auto_renew ? t("yes") : t("no")),
            },
            {
              key: "actions",
              header: t("actions"),
              sortable: false,
              render: (row: Subscription & { school_name?: string; plan_name?: string; plan_price?: number }) => (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => openManage(row)}>
                    Manage Plan
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmBilling({ action: "bill", row })}
                    loading={billingBusy === `bill:${row.subscription_id}`}
                  >
                    Bill now
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setConfirmBilling({ action: "pay", row })}
                    loading={billingBusy === `pay:${row.subscription_id}`}
                  >
                    Mark paid
                  </Button>
                </div>
              ),
            },
          ]}
          emptyKind={search.trim() || statusFilter !== "ALL" ? "no-results" : "first-use"}
          emptyMessage={t("no_subscriptions", { defaultValue: "No matching subscriptions." })}
          keyField="subscription_id"
        />
      </Card>

      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <div>
            <h2 className="text-heading">Billing invoices</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Platform invoices issued to schools. Marking one paid extends the subscription when it is renewal time.
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{invoices.length} invoice{invoices.length === 1 ? "" : "s"}</span>
        </div>
        <DataTable
          embedded
          pageSize={25}
          data={invoices}
          columns={[
            { key: "invoice_number", header: "Invoice" },
            {
              key: "tenant_id",
              header: "School",
              render: (row: PlatformInvoice) =>
                tenants.find((ten) => ten.tenant_id === row.tenant_id)?.school_name || row.tenant_id,
            },
            {
              key: "amount",
              header: "Amount",
              render: (row: PlatformInvoice) => (
                <span className="tabular-nums font-medium">{formatKESCompact(Number(row.amount))}</span>
              ),
            },
            {
              key: "due_date",
              header: "Due",
              render: (row: PlatformInvoice) => formatShortDate(row.due_date || ""),
            },
            {
              key: "status",
              header: t("status"),
              render: (row: PlatformInvoice) => (
                <Badge variant={platformStatusTone(row.status)}>{platformStatusLabel(row.status)}</Badge>
              ),
            },
            {
              key: "actions",
              header: t("actions"),
              sortable: false,
              render: (row: PlatformInvoice) =>
                String(row.status || "").toUpperCase() === "PAID" ? (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {row.paid_at ? `Paid ${formatShortDate(row.paid_at)}` : "Paid"}
                  </span>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setConfirmInvoice(row)}>
                    Mark paid
                  </Button>
                ),
            },
          ]}
          emptyMessage="No platform invoices yet."
          emptyDescription="Invoices appear here when a school is billed, manually or by the subscription cycle."
          keyField="invoice_id"
        />
      </Card>

      <Dialog
        open={planManagerOpen}
        onClose={() => setPlanManagerOpen(false)}
        title="Plans and features"
        className="max-w-2xl"
      >
        <div className="space-y-4">
          {planError && (
            <p role="alert" className="text-sm text-danger">
              {planError}
            </p>
          )}
          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 divide-y divide-slate-100">
            {allPlans.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">No plans in the catalogue.</p>
            ) : (
              allPlans.map((plan) => (
                <div key={plan.plan_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{plan.name}</span>{" "}
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{plan.plan_code}</span>{" "}
                    <Badge variant={plan.is_active === false ? "default" : "success"}>
                      {plan.is_active === false ? "Inactive" : "Active"}
                    </Badge>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatKESCompact(Number(plan.price_termly ?? 0))}/term · up to {Number(plan.max_learners ?? 0).toLocaleString()} learners
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => startEditPlan(plan)}>
                    Edit
                  </Button>
                </div>
              ))
            )}
          </div>

          <form onSubmit={savePlan} className="space-y-4 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {planEditingId ? "Edit plan" : "Create plan"}
              </h3>
              {planEditingId && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPlanEditingId(null);
                    setPlanForm(emptyPlanForm());
                    setPlanError("");
                  }}
                >
                  New plan
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {!planEditingId && (
                <FormField label="Plan code" required helper="Unique code such as STANDARD.">
                  <input
                    required
                    className="input-field font-mono uppercase"
                    value={planForm.plan_code}
                    onChange={(e) => setPlanForm({ ...planForm, plan_code: e.target.value })}
                  />
                </FormField>
              )}
              <FormField label="Plan name" required>
                <input
                  required
                  className="input-field"
                  value={planForm.name}
                  onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                />
              </FormField>
              <FormField label="Termly price (KES)" helper="Used for invoices and revenue.">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className="input-field tabular-nums"
                  value={planForm.price_termly}
                  onChange={(e) => setPlanForm({ ...planForm, price_termly: e.target.value })}
                />
              </FormField>
              <FormField label="Monthly price (KES)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className="input-field tabular-nums"
                  value={planForm.price_monthly}
                  onChange={(e) => setPlanForm({ ...planForm, price_monthly: e.target.value })}
                />
              </FormField>
              <FormField label="Yearly price (KES)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className="input-field tabular-nums"
                  value={planForm.price_yearly}
                  onChange={(e) => setPlanForm({ ...planForm, price_yearly: e.target.value })}
                />
              </FormField>
              <FormField label="Learner limit" helper="0 means no enforced limit in billing UI.">
                <input
                  type="number"
                  min={0}
                  className="input-field tabular-nums"
                  value={planForm.max_learners}
                  onChange={(e) => setPlanForm({ ...planForm, max_learners: e.target.value })}
                />
              </FormField>
              <FormField label="Staff limit">
                <input
                  type="number"
                  min={0}
                  className="input-field tabular-nums"
                  value={planForm.max_staff}
                  onChange={(e) => setPlanForm({ ...planForm, max_staff: e.target.value })}
                />
              </FormField>
              <FormField label="Description">
                <input
                  className="input-field"
                  value={planForm.description}
                  onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
                />
              </FormField>
            </div>
            <FormField label="Feature keys" helper="Comma-separated keys such as cbc_assessment, advanced_fees, mpesa_payments.">
              <input
                className="input-field font-mono"
                value={planForm.features}
                onChange={(e) => setPlanForm({ ...planForm, features: e.target.value })}
              />
            </FormField>
            {planEditingId && (
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                  checked={planForm.is_active}
                  onChange={(e) => setPlanForm({ ...planForm, is_active: e.target.checked })}
                />
                <span>Plan is available for onboarding and billing</span>
              </label>
            )}
            <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-3">
              <Button type="button" variant="secondary" onClick={() => setPlanManagerOpen(false)}>
                Close
              </Button>
              <Button type="submit" loading={planSaving}>
                {planEditingId ? "Save plan" : "Create plan"}
              </Button>
            </div>
          </form>
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirmInvoice)}
        onClose={() => setConfirmInvoice(null)}
        onConfirm={markInvoicePaid}
        loading={invoiceBusy}
        variant="primary"
        title={`Mark invoice ${confirmInvoice?.invoice_number || ""} as paid?`}
        description={`This records ${formatKESCompact(Number(confirmInvoice?.amount || 0))} as received for ${tenants.find((ten) => ten.tenant_id === confirmInvoice?.tenant_id)?.school_name || confirmInvoice?.tenant_id || "the school"}.`}
        consequence="The invoice is closed as PAID. If it covers the next billing period, the school's subscription end date moves forward."
        confirmLabel="Mark Invoice Paid"
      />

      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} title="Manage School Subscription" className="max-w-md">
        <form onSubmit={handleFormSubmit} className="space-y-4">
          <FormField label="Subscription Plan" required>
            <select
              className="input-field"
              value={editForm.plan_id}
              onChange={(e) => setEditForm({ ...editForm, plan_id: e.target.value })}
              required
            >
              {plans.map((p) => (
                <option key={p.plan_id} value={p.plan_id}>
                  {p.name} — {formatKESCompact(p.price_termly)}/term
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Billing Status" required>
            <select
              className="input-field"
              value={editForm.status}
              onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
              required
            >
              <option value="ACTIVE">Active</option>
              <option value="PAST_DUE">Past due (Grace warning)</option>
              <option value="SUSPENDED">Suspended (Lock access)</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </FormField>

          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
              checked={editForm.auto_renew}
              onChange={(e) => setEditForm({ ...editForm, auto_renew: e.target.checked })}
            />
            <span>Auto-renew subscription each billing cycle</span>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Subscription
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmSuspend}
        onClose={() => setConfirmSuspend(false)}
        onConfirm={applySave}
        loading={saving}
        variant="danger"
        title={`Confirm ${platformStatusLabel(editForm.status)} status?`}
        description="Marking a school subscription as Suspended or Cancelled disables access for school users until settled."
        confirmLabel="Confirm Status Change"
      />

      <ConfirmDialog
        open={Boolean(confirmBilling)}
        onClose={() => setConfirmBilling(null)}
        onConfirm={async () => {
          if (!confirmBilling) return;
          const { action, row } = confirmBilling;
          setConfirmBilling(null);
          if (action === "bill") await billNow(row);
          else await markPaid(row);
        }}
        loading={Boolean(billingBusy)}
        variant="primary"
        title={
          confirmBilling?.action === "bill"
            ? `Issue invoice for ${confirmBilling.row.school_name}?`
            : `Mark ${confirmBilling?.row.school_name} as paid?`
        }
        description={
          confirmBilling?.action === "bill"
            ? `This creates an invoice for ${confirmBilling.row.plan_name} (${formatKESCompact(confirmBilling.row.plan_price)}/term), due in 14 days.`
            : `This records payment for ${confirmBilling?.row.plan_name} (${formatKESCompact(confirmBilling?.row.plan_price)}/term) and extends the school's billing period by one term.`
        }
        confirmLabel={confirmBilling?.action === "bill" ? "Issue Invoice" : "Confirm Payment"}
      />

      <ConfirmDialog
        open={confirmReminders}
        onClose={() => setConfirmReminders(false)}
        onConfirm={async () => {
          setConfirmReminders(false);
          await sendReminders();
        }}
        loading={reminding}
        variant="warning"
        title="Send overdue payment reminders?"
        description={(() => {
          const pastDue = enrichedSubs.filter((s) => s.status === "PAST_DUE");
          if (pastDue.length === 0) return "No schools are currently marked past due.";
          const names = pastDue.slice(0, 5).map((s) => s.school_name).join(", ");
          const extra = pastDue.length > 5 ? ` and ${pastDue.length - 5} more` : "";
          return `This will email school administrators at ${pastDue.length} past-due school${pastDue.length === 1 ? "" : "s"}: ${names}${extra}.`;
        })()}
        consequence="Each administrator receives an overdue invoice notice with their balance and renewal link."
        confirmLabel="Send Reminders"
      />
    </div>
  );
}

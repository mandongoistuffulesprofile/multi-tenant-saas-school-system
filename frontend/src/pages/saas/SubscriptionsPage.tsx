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
import Card, { KPIStatCard } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import Dialog from "../../components/dialog/Dialog";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import { FormField } from "../../components/molecules/FormField";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { Plan, Subscription, Tenant } from "../../lib/types";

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

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [sRes, pRes, tRes] = await Promise.all([
        api.get("/platform/subscriptions"),
        api.get("/platform/plans"),
        api.get("/platform/tenants"),
      ]);
      setSubs(Array.isArray(sRes.data) ? sRes.data : []);
      setPlans(Array.isArray(pRes.data) ? pRes.data : []);
      setTenants(Array.isArray(tRes.data) ? tRes.data : []);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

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
    <div className="p-4 space-y-6">
      <div>
        <h1 className="text-display font-display text-slate-900">{t("saas.subscriptions")}</h1>
        <p className="text-caption mt-1">Manage school billing tiers, renewal preferences, and overdue plans.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPIStatCard title={t("saas.total_plans", { defaultValue: "Total Plans" })} value={plans.length} />
        <KPIStatCard
          title={t("saas.active_subs", { defaultValue: "Active Subscriptions" })}
          value={visibleSubs.filter((s) => s.status === "ACTIVE").length}
        />
        <KPIStatCard
          title="Termly Revenue"
          value={formatKESCompact(termlyRevenue)}
        />
        <KPIStatCard
          title={t("saas.arrears", { defaultValue: "Past Due" })}
          value={visibleSubs.filter((s) => s.status === "PAST_DUE").length}
        />
      </div>

      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              className="input-field max-w-xs"
              placeholder="Search by school or subdomain…"
              aria-label="Search subscriptions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button variant="secondary" onClick={sendReminders} loading={reminding}>
              Send overdue reminders
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["ALL", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border tabular-nums ${
                  statusFilter === st
                    ? "bg-brand-800 text-white border-brand-800"
                    : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                }`}
              >
                {st === "ALL" ? `All (${countByStatus(st)})` : `${platformStatusLabel(st)} (${countByStatus(st)})`}
              </button>
            ))}
          </div>
        </div>

        <DataTable
          data={filteredSubs}
          columns={[
            {
              key: "school_name",
              header: "School",
              render: (row: Subscription) => (
                <div>
                  <span className="font-semibold text-slate-900 block">{row.school_name}</span>
                  {row.subdomain && <span className="text-xs text-slate-500 font-mono">{schoolHost(row.subdomain)}</span>}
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

          <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
              checked={editForm.auto_renew}
              onChange={(e) => setEditForm({ ...editForm, auto_renew: e.target.checked })}
            />
            <span>Auto-renew subscription each billing cycle</span>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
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
    </div>
  );
}

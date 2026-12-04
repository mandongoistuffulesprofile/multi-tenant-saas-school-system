import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import Card, { KPIStatCard } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import Dialog from "../../components/dialog/Dialog";
import { useToast } from "../../components/toast/ToastProvider";
import { Plan, Subscription } from "../../lib/types";

/**
 * Billing: one school per row.
 *
 * The platform operator's question is per school — "what do they pay, are they
 * paying, are they at risk" — so this is a tenant-shaped table, not a
 * subscription-shaped one. `GET /platform/subscriptions` returns only ids, so
 * the school names and plan names are joined from the tenants and plans lists;
 * without that the table showed two raw UUID columns.
 *
 * The write path is `POST /platform/subscriptions` (upsert on tenant_id), which
 * existed with no UI at all before this screen.
 *
 * Deliberately absent: invoice and payment tracking. `platform_invoices` has no
 * writer in the backend, so any "invoices" or "paid" figure here would be
 * invented. The note under the KPIs says so instead.
 */

interface TenantRow {
  tenant_id: string;
  school_name?: string;
  subdomain?: string;
  learners?: number;
  status?: string;
}

const STATUSES = ["ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"];

const statusTone: Record<string, string> = {
  ACTIVE: "bg-kenyan-green/20 text-kenyan-green",
  PAST_DUE: "bg-amber-100 text-amber-700",
  SUSPENDED: "bg-red-100 text-red-700",
  CANCELLED: "bg-gray-100 text-gray-700",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusTone[status] || statusTone.CANCELLED}`}>
      {status}
    </span>
  );
}

function shortDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

/** Days until ends_at; null when there is no end date (open-ended plan). */
function daysLeft(endsAt?: string | null): number | null {
  if (!endsAt) return null;
  const end = new Date(endsAt).getTime();
  if (Number.isNaN(end)) return null;
  return Math.ceil((end - Date.now()) / 86_400_000);
}

export default function SubscriptionsPage() {
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [editing, setEditing] = useState<Subscription | null>(null);
  const [form, setForm] = useState({ plan_id: "", status: "ACTIVE", auto_renew: true });
  const [saving, setSaving] = useState(false);

  const load = () => {
    setState("loading");
    Promise.all([
      api.get("/platform/subscriptions").catch(() => ({ data: [] })),
      api.get("/platform/plans").catch(() => ({ data: [] })),
      // Best effort: without tenant names the table falls back to ids.
      api.get("/platform/tenants").catch(() => ({ data: [] })),
    ])
      .then(([s, p, t]) => {
        setSubs(Array.isArray(s.data) ? s.data : []);
        setPlans(Array.isArray(p.data) ? p.data : []);
        setTenants(Array.isArray(t.data) ? t.data : (t.data?.data ?? []));
        setState("content");
      })
      .catch(() => setState("error"));
  };

  useEffect(load, []);

  const planById = useMemo(() => {
    const map = new Map<string, Plan>();
    plans.forEach((p) => map.set(p.plan_id, p));
    return map;
  }, [plans]);

  const tenantById = useMemo(() => {
    const map = new Map<string, TenantRow>();
    tenants.forEach((t) => map.set(t.tenant_id, t));
    return map;
  }, [tenants]);

  const rows = useMemo(
    () =>
      subs.map((sub) => {
        const plan = planById.get(sub.plan_id);
        const tenant = tenantById.get(sub.tenant_id);
        return {
          ...sub,
          school_name: tenant?.school_name || sub.tenant_id,
          subdomain: tenant?.subdomain || "",
          plan_name: plan?.name || plan?.plan_code || "Unknown plan",
          plan_price: plan?.price_monthly ?? 0,
          plan_limit: plan?.max_learners ?? 0,
          learners: tenant?.learners ?? null,
        };
      }),
    [subs, planById, tenantById],
  );

  // Plan value, not collected revenue: nothing in the backend records payment
  // against a subscription, so this must never be labelled "collected".
  const mrr = rows
    .filter((r) => r.status === "ACTIVE" && r.auto_renew)
    .reduce((sum, r) => sum + (Number(r.plan_price) || 0), 0);
  const active = rows.filter((r) => r.status === "ACTIVE").length;
  const pastDue = rows.filter((r) => r.status === "PAST_DUE").length;
  const expiring = rows.filter((r) => {
    const days = daysLeft(r.ends_at);
    return days !== null && days <= 30;
  }).length;

  const openEdit = (row: Subscription) => {
    setEditing(row);
    setForm({ plan_id: row.plan_id, status: row.status, auto_renew: row.auto_renew });
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await api.post("/platform/subscriptions", {
        tenant_id: editing.tenant_id,
        plan_id: form.plan_id,
        status: form.status,
        auto_renew: form.auto_renew,
      });
      toast("Billing updated", { type: "success" });
      setEditing(null);
      load();
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not update billing", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={load} />;

  return (
    <div className="space-y-6 p-4">
      <div>
        <h1 className="text-display font-display">Billing</h1>
        <p className="text-sm text-slate-600">
          What each school is on, and whether it is up to date.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPIStatCard title="Active schools" value={active} />
        <KPIStatCard title="Plan value / month" value={`KES ${mrr.toLocaleString()}`} />
        <KPIStatCard title="Past due" value={pastDue} />
        <KPIStatCard title="Ending within 30 days" value={expiring} />
      </div>

      <p className="text-xs text-slate-500">
        Plan value, not money received. Invoices and payments are not tracked by the platform yet,
        so a school marked past due is a note for follow-up, not a recorded debt.
      </p>

      <Card className="p-4">
        <DataTable
          data={rows}
          keyField="subscription_id"
          emptyMessage="No school has a plan yet. Create one from Onboard, or set it here."
          columns={[
            {
              key: "school_name",
              header: "School",
              sortable: true,
              render: (row: any) => (
                <span>
                  <b className="font-medium text-slate-900">{row.school_name}</b>
                  {row.subdomain ? (
                    <span className="block font-mono text-[10px] text-slate-400">{row.subdomain}</span>
                  ) : null}
                </span>
              ),
            },
            {
              key: "plan_name",
              header: "Plan",
              sortable: true,
              render: (row: any) => (
                <span>
                  {row.plan_name}
                  <span className="block text-[10px] text-slate-400">
                    KES {Number(row.plan_price).toLocaleString()}/mo
                    {row.plan_limit ? ` · up to ${row.plan_limit} learners` : ""}
                  </span>
                </span>
              ),
            },
            {
              key: "learners",
              header: "Learners",
              render: (row: any) =>
                row.learners == null ? "—" : (
                  <span className={row.plan_limit && row.learners > row.plan_limit ? "font-semibold text-amber-700" : ""}>
                    {row.learners}
                    {row.plan_limit ? <span className="text-slate-400"> / {row.plan_limit}</span> : null}
                  </span>
                ),
            },
            { key: "status", header: "Billing", render: (row: any) => <StatusBadge status={row.status} /> },
            { key: "started_at", header: "Started", render: (row: any) => shortDate(row.started_at) },
            {
              key: "ends_at",
              header: "Ends",
              render: (row: any) => {
                const days = daysLeft(row.ends_at);
                if (days === null) return <span className="text-slate-400">Open-ended</span>;
                const soon = days <= 30;
                return (
                  <span className={soon ? "font-medium text-amber-700" : ""}>
                    {shortDate(row.ends_at)}
                    {soon ? <span className="block text-[10px]">{days <= 0 ? "expired" : `${days} days left`}</span> : null}
                  </span>
                );
              },
            },
            {
              key: "actions",
              header: "Actions",
              render: (row: any) => (
                <button
                  type="button"
                  onClick={() => openEdit(row)}
                  className="rounded-lg border px-2.5 py-1 text-xs font-medium text-kenyan-red transition hover:bg-kenyan-red/5"
                >
                  Change
                </button>
              ),
            },
          ]}
        />
      </Card>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title="Change plan & billing" className="max-w-md">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {editing ? tenantById.get(editing.tenant_id)?.school_name || editing.tenant_id : ""}
          </p>

          <div>
            <label className="label mb-1 block" htmlFor="plan">Plan</label>
            <select
              id="plan"
              className="input-field"
              value={form.plan_id}
              onChange={(e) => setForm({ ...form, plan_id: e.target.value })}
            >
              {plans.filter((p) => p.is_active !== false).map((p) => (
                <option key={p.plan_id} value={p.plan_id}>
                  {p.name} — KES {Number(p.price_monthly).toLocaleString()}/mo
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label mb-1 block" htmlFor="status">Billing status</label>
            <select
              id="status"
              className="input-field"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Suspending the school itself is a separate action on the Tenants page.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={form.auto_renew}
              onChange={(e) => setForm({ ...form, auto_renew: e.target.checked })}
            />
            Renew automatically
          </label>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="primary" loading={saving} onClick={save}>Save</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

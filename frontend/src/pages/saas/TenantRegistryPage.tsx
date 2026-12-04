import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useToast } from "../../components/toast/ToastProvider";
import Card from "../../components/atoms/Card";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { api } from "../../lib/api";
import { Plan, Subscription } from "../../lib/types";

/**
 * Tenant registry — one row per school, and the only list an operator needs to
 * answer "is this school set up, what do they pay, are they up to date".
 *
 * Plan and billing used to be visible only on the Subscriptions page, so an
 * operator working here had to hold two screens in their head and match rows by
 * tenant id. The join is client-side because `/platform/subscriptions` returns
 * ids only (no school name, no subdomain).
 */
export default function TenantRegistryPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [tenants, setTenants] = useState<any[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);

  const fetchTenants = () => {
    setState("loading");
    // The tenant list is the page: if it fails, say so rather than show an
    // empty registry that reads as "no schools exist".
    api
      .get("/platform/tenants")
      .then(async (tRes) => {
        const list = Array.isArray(tRes.data) ? tRes.data : (tRes.data?.data || []);
        setTenants(list);
        setState("content");
        const [sRes, pRes] = await Promise.all([
          api.get("/platform/subscriptions").catch(() => ({ data: [] })),
          api.get("/platform/plans").catch(() => ({ data: [] })),
        ]);
        setSubs(Array.isArray(sRes.data) ? sRes.data : []);
        setPlans(Array.isArray(pRes.data) ? pRes.data : []);
      })
      .catch(() => setState("error"));
  };

  useEffect(fetchTenants, []);

  const subByTenant = useMemo(() => {
    const map = new Map<string, Subscription>();
    subs.forEach((s) => map.set(s.tenant_id, s));
    return map;
  }, [subs]);

  const planById = useMemo(() => {
    const map = new Map<string, Plan>();
    plans.forEach((p) => map.set(p.plan_id, p));
    return map;
  }, [plans]);

  const handleToggleStatus = async (tenantId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
    try {
      await api.put(`/platform/tenants/${tenantId}/status`, { status: nextStatus });
      toast(nextStatus === "SUSPENDED" ? "Tenant suspended" : "Tenant activated", { type: "success" });
      fetchTenants();
    } catch {
      toast("Failed to update tenant status", { type: "error" });
    } finally {
      setPending(null);
    }
  };

  // Suspending a school locks out its whole community — require explicit
  // confirmation with the school name spelled out.
  const [pending, setPending] = useState<{ tenantId: string; schoolName: string } | null>(null);
  const requestToggle = (row: any) => {
    if (row.status === "SUSPENDED") return handleToggleStatus(row.tenant_id, row.status);
    setPending({ tenantId: row.tenant_id, schoolName: row.school_name || row.subdomain || "this school" });
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={fetchTenants} />;

  return (
    <div className="p-4 space-y-4">
      <h1 className="text-display font-display">{t("saas.tenants")}</h1>
      <Card className="p-4">
        <DataTable
          data={tenants}
          columns={[
            { key: "school_name", header: "School" },
            { key: "subdomain", header: t("subdomain") },
            { key: "learners", header: "Learners" },
            {
              key: "plan",
              header: "Plan",
              render: (row: any) => {
                const sub = subByTenant.get(row.tenant_id);
                if (!sub) return <span className="text-xs text-slate-400">No plan</span>;
                const plan = planById.get(sub.plan_id);
                return (
                  <Link
                    to="/platform/subscriptions"
                    className="text-xs font-medium text-kenyan-red hover:underline"
                  >
                    {plan?.name || "Unknown plan"}
                  </Link>
                );
              },
            },
            {
              key: "billing",
              header: "Billing",
              render: (row: any) => {
                const sub = subByTenant.get(row.tenant_id);
                return sub ? (
                  <BadgeVariant status={sub.status} />
                ) : (
                  <span className="text-xs text-slate-400">—</span>
                );
              },
            },
            {
              key: "onboarding_status",
              header: "Setup",
              render: (row: any) => (
                <span className="text-xs">
                  {row.onboarding_status || "—"}
                  {row.onboarding_step ? ` (${row.onboarding_step})` : ""}
                </span>
              ),
            },
            {
              key: "status",
              header: t("status"),
              render: (row: any) => <BadgeVariant status={row.status || "ACTIVE"} />,
            },
            {
              key: "actions",
              header: t("actions"),
              render: (row: any) => (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => navigate(`/platform/tenants/${row.tenant_id}/setup`)}
                    className="rounded-lg border px-2.5 py-1 text-xs font-medium text-kenyan-red transition hover:bg-kenyan-red/5"
                  >
                    Setup
                  </button>
                  <button
                    type="button"
                    onClick={() => requestToggle(row)}
                    className="rounded-lg border px-2.5 py-1 text-xs font-medium text-gray-700 transition hover:bg-gray-100"
                  >
                    {row.status === "SUSPENDED" ? "Activate" : "Suspend"}
                  </button>
                </div>
              ),
            },
          ]}
          emptyMessage={"No tenants registered yet. Onboard the first school to get started."}
          keyField="tenant_id"
        />
      </Card>

      {pending && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setPending(null)}
        >
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">
            <div>
              <h3 className="text-heading font-display">Suspend {pending.schoolName}?</h3>
              <p className="text-body mt-2 text-gray-600">
                Every user at this school — admins, teachers, BOM and parents — will be locked out until
                the tenant is reactivated. Existing data is preserved.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPending(null)}
                className="rounded-lg border px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleToggleStatus(pending.tenantId, "ACTIVE")}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Suspend school
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function BadgeVariant({ status }: { status: string }) {
  const colors: Record<string, string> = {
    ACTIVE: "bg-kenyan-green/20 text-kenyan-green",
    PAST_DUE: "bg-amber-100 text-amber-700",
    SUSPENDED: "bg-red-100 text-red-700",
    CANCELLED: "bg-gray-100 text-gray-700",
  };
  return (
    <span
      className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${colors[status] || "bg-gray-100 text-gray-700"}`}
    >
      {status}
    </span>
  );
}

import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useToast } from "../../components/toast/ToastProvider";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { api } from "../../lib/api";
import { schoolHost } from "../../lib/platformDomain";
import {
  describeOnboardingProgress,
  isPlatformInternalTenant,
  platformStatusLabel,
  platformStatusTone,
} from "../../lib/platform";
import { Tenant } from "../../lib/types";

type StatusFilter = "ALL" | "ACTIVE" | "GRACE_PERIOD" | "SUSPENDED";

export default function TenantRegistryPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [pendingAction, setPendingAction] = useState<{
    tenantId: string;
    schoolName: string;
    currentStatus: string;
    nextStatus: "ACTIVE" | "SUSPENDED";
  } | null>(null);
  const [conflict, setConflict] = useState<{
    tenantId: string;
    schoolName: string;
    desired: "ACTIVE" | "SUSPENDED";
    message: string;
  } | null>(null);
  const [updating, setUpdating] = useState(false);

  const fetchTenants = useCallback(async (showSpinner = true) => {
    if (showSpinner) setState("loading");
    try {
      const res = await api.get("/platform/tenants");
      const list: Tenant[] = Array.isArray(res.data) ? res.data : res.data?.data || [];
      setTenants(list.filter((row) => !isPlatformInternalTenant(row)));
      setState("content");
    } catch {
      if (showSpinner) setState("error");
    }
  }, []);

  useEffect(() => {
    void fetchTenants(true);
  }, [fetchTenants]);

  const applyStatus = async (
    tenantId: string,
    schoolName: string,
    nextStatus: "ACTIVE" | "SUSPENDED",
    expectedStatus: string,
  ) => {
    setUpdating(true);
    try {
      await api.put(`/platform/tenants/${tenantId}/status`, {
        status: nextStatus,
        expected_status: expectedStatus,
      });
      setConflict(null);
      toast(
        nextStatus === "SUSPENDED"
          ? `${schoolName} has been suspended.`
          : `${schoolName} is now active.`,
        {
          title: nextStatus === "SUSPENDED" ? "School suspended" : "School activated",
          type: nextStatus === "SUSPENDED" ? "warning" : "success",
        },
      );
      setPendingAction(null);
      await fetchTenants(false);
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { message?: string } } };
      if (e?.response?.status === 409) {
        await fetchTenants(false);
        setPendingAction(null);
        setConflict({
          tenantId,
          schoolName,
          desired: nextStatus,
          message: e?.response?.data?.message || "This school's status was updated by another operator.",
        });
        return;
      }
      toast(e?.response?.data?.message || "Failed to update school status.", { type: "error" });
    } finally {
      setUpdating(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!pendingAction) return;
    await applyStatus(
      pendingAction.tenantId,
      pendingAction.schoolName,
      pendingAction.nextStatus,
      pendingAction.currentStatus,
    );
  };

  const retryConflict = async () => {
    if (!conflict) return;
    const fresh = tenants.find((row) => row.tenant_id === conflict.tenantId);
    if (!fresh) {
      setConflict(null);
      return;
    }
    const freshStatus = String(fresh.status || "ACTIVE").toUpperCase();
    if (freshStatus === conflict.desired) {
      toast(`${fresh.school_name} is already ${platformStatusLabel(conflict.desired).toLowerCase()}.`, {
        type: "info",
      });
      setConflict(null);
      return;
    }
    await applyStatus(fresh.tenant_id, fresh.school_name || "", conflict.desired, freshStatus);
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Unable to load registered schools."
        onRetry={() => void fetchTenants(true)}
      />
    );
  }

  const countByStatus = {
    ALL: tenants.length,
    ACTIVE: tenants.filter((r) => String(r.status || "ACTIVE").toUpperCase() === "ACTIVE").length,
    GRACE_PERIOD: tenants.filter((r) => String(r.status || "").toUpperCase() === "GRACE_PERIOD").length,
    SUSPENDED: tenants.filter((r) => String(r.status || "").toUpperCase() === "SUSPENDED").length,
  };

  const filtered = tenants.filter((row) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      String(row.school_name || "").toLowerCase().includes(q) ||
      String(row.subdomain || "").toLowerCase().includes(q) ||
      String(row.county || "").toLowerCase().includes(q);
    const st = String(row.status || "ACTIVE").toUpperCase();
    const matchesStatus = statusFilter === "ALL" || st === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-display font-display text-slate-900">{t("saas.tenants")}</h1>
          <p className="text-caption mt-1">
            Review onboarding progress, launch school setup, or suspend and reinstate licences.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/platform/subscriptions"
            className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Subscriptions
          </Link>
          <Button size="sm" onClick={() => navigate("/platform/onboard")}>
            Onboard New School
          </Button>
        </div>
      </div>

      {conflict && (
        <div
          role="status"
          className="p-4 bg-amber-50 border border-amber-300 text-amber-950 text-sm rounded-xl flex flex-wrap items-center justify-between gap-3"
        >
          <p>
            <strong className="font-semibold">{conflict.schoolName}</strong> — {conflict.message}
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => void retryConflict()}>
              Retry {conflict.desired === "SUSPENDED" ? "suspend" : "activate"}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConflict(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="search"
            className="input-field max-w-xs"
            placeholder="Search by school, subdomain, or county…"
            aria-label="Search schools"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: "ALL", label: `All (${countByStatus.ALL})` },
              { id: "ACTIVE", label: `Active (${countByStatus.ACTIVE})` },
              { id: "GRACE_PERIOD", label: `Grace period (${countByStatus.GRACE_PERIOD})` },
              { id: "SUSPENDED", label: `Suspended (${countByStatus.SUSPENDED})` },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border tabular-nums ${
                  statusFilter === item.id
                    ? "bg-brand-800 text-white border-brand-800"
                    : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <DataTable
          data={filtered}
          columns={[
            {
              key: "school_name",
              header: "School",
              render: (row: Tenant) => (
                <div>
                  <span className="font-medium text-slate-900 block">{row.school_name}</span>
                  <span className="text-xs text-slate-500">{row.county || "Kenya"}</span>
                </div>
              ),
            },
            {
              key: "subdomain",
              header: t("subdomain"),
              render: (row: Tenant) => <span className="font-mono text-xs">{schoolHost(row.subdomain)}</span>,
            },
            {
              key: "learners",
              header: "Learners",
              render: (row: Tenant) => <span className="font-mono tabular-nums">{Number(row.learners ?? 0).toLocaleString()}</span>,
            },
            {
              key: "onboarding_status",
              header: "Setup",
              render: (row: Tenant) => {
                const prog = describeOnboardingProgress(row.onboarding_status, row.onboarding_step);
                return (
                  <div className="min-w-[150px]">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1 gap-2">
                      <span>{prog.label}</span>
                      <span className="tabular-nums font-medium">{prog.percent}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          prog.variant === "success"
                            ? "bg-emerald-600"
                            : prog.variant === "info"
                              ? "bg-blue-600"
                              : prog.variant === "warning"
                                ? "bg-amber-500"
                                : "bg-slate-400"
                        }`}
                        style={{ width: `${prog.percent}%` }}
                      />
                    </div>
                  </div>
                );
              },
            },
            {
              key: "status",
              header: t("status"),
              render: (row: Tenant) => {
                const st = row.status || "ACTIVE";
                return <Badge variant={platformStatusTone(st)}>{platformStatusLabel(st)}</Badge>;
              },
            },
            {
              key: "actions",
              header: t("actions"),
              sortable: false,
              render: (row: Tenant) => {
                const st = String(row.status || "ACTIVE").toUpperCase();
                const nextStatus = st === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
                return (
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/platform/tenants/${row.tenant_id}/setup`)}
                    >
                      Setup
                    </Button>
                    <Button
                      size="sm"
                      variant={nextStatus === "SUSPENDED" ? "danger" : "primary"}
                      onClick={() =>
                        setPendingAction({
                          tenantId: row.tenant_id,
                          schoolName: row.school_name || row.subdomain || "",
                          currentStatus: st,
                          nextStatus,
                        })
                      }
                    >
                      {st === "SUSPENDED" ? "Activate" : "Suspend"}
                    </Button>
                  </div>
                );
              },
            },
          ]}
          emptyKind={search.trim() || statusFilter !== "ALL" ? "no-results" : "first-use"}
          emptyMessage={
            search.trim() || statusFilter !== "ALL"
              ? "No schools match the current search or filter."
              : "No schools onboarded yet."
          }
          emptyDescription={
            search.trim() || statusFilter !== "ALL"
              ? "Try a different search term or reset the status filter."
              : "Click Onboard New School to create the first school workspace."
          }
          keyField="tenant_id"
        />
      </Card>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        onConfirm={handleConfirmToggle}
        loading={updating}
        variant={pendingAction?.nextStatus === "SUSPENDED" ? "danger" : "primary"}
        title={
          pendingAction?.nextStatus === "SUSPENDED"
            ? `Suspend ${pendingAction.schoolName}?`
            : `Activate ${pendingAction?.schoolName}?`
        }
        description={
          pendingAction?.nextStatus === "SUSPENDED"
            ? "Every user at this school — head teacher, teachers, bursar, and parents — will be locked out until reactivated."
            : "This restores sign-in access for all staff and parents at this school."
        }
        consequence={
          pendingAction?.nextStatus === "SUSPENDED"
            ? "Existing learner, fee, and assessment records remain safely stored."
            : undefined
        }
        confirmLabel={pendingAction?.nextStatus === "SUSPENDED" ? "Suspend School" : "Activate School"}
      />
    </div>
  );
}

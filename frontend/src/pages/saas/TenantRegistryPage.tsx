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

type StatusFilter = "ALL" | "ACTIVE" | "GRACE_PERIOD" | "SUSPENDED" | "ARCHIVED";

export default function TenantRegistryPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [pendingAction, setPendingAction] = useState<{
    tenantId: string;
    schoolName: string;
    subdomain: string;
    learners: number;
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
  const [showDemo, setShowDemo] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purging, setPurging] = useState(false);

  const fetchTenants = useCallback(async (showSpinner = true) => {
    if (showSpinner) setState("loading");
    try {
      const res = await api.get("/platform/tenants");
      const list: Tenant[] = Array.isArray(res.data) ? res.data : res.data?.data || [];
      setTenants(list.filter((row) => !isPlatformInternalTenant(row)));
      setState("content");
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setErrorMessage(e?.response?.data?.message || e?.message || "Unable to load registered schools.");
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

  const handlePurgeAll = async () => {
    setPurging(true);
    try {
      const res = await api.post("/platform/tenants/purge-non-platform");
      const count = Number(res.data?.purged ?? 0);
      toast(`Removed ${count} non-platform school${count === 1 ? "" : "s"}.`, {
        title: "Registry cleaned",
        type: "success",
      });
      setPurgeOpen(false);
      await fetchTenants(true);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      toast(e?.response?.data?.message || "Failed to purge non-platform schools.", { type: "error" });
    } finally {
      setPurging(false);
    }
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
        message={errorMessage || "Unable to load registered schools."}
        onRetry={() => void fetchTenants(true)}
      />
    );
  }

  const visibleTenants = showDemo ? tenants : tenants.filter((row) => !row.is_demo);

  const countByStatus = {
    ALL: visibleTenants.length,
    ACTIVE: visibleTenants.filter((r) => String(r.status || "ACTIVE").toUpperCase() === "ACTIVE").length,
    GRACE_PERIOD: visibleTenants.filter((r) => String(r.status || "").toUpperCase() === "GRACE_PERIOD").length,
    SUSPENDED: visibleTenants.filter((r) => String(r.status || "").toUpperCase() === "SUSPENDED").length,
    ARCHIVED: visibleTenants.filter((r) => String(r.status || "").toUpperCase() === "ARCHIVED").length,
  };

  const filtered = visibleTenants.filter((row) => {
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">{t("saas.tenants")}</h1>
          <p className="text-caption mt-1">
            Review onboarding progress, launch school setup, or manage licences.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/platform/subscriptions" className="btn-secondary">
            Subscriptions
          </Link>
          <Button variant="danger-outline" onClick={() => setPurgeOpen(true)}>
            Purge non-platform schools
          </Button>
          <Button onClick={() => navigate("/platform/onboard")}>
            Onboard school
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "All schools", value: countByStatus.ALL, tone: "text-slate-600" },
          { label: "Active", value: countByStatus.ACTIVE, tone: "text-success-600" },
          { label: "Grace period", value: countByStatus.GRACE_PERIOD, tone: "text-warning-600" },
          { label: "Suspended", value: countByStatus.SUSPENDED, tone: "text-danger-600" },
          { label: "Archived", value: countByStatus.ARCHIVED, tone: "text-slate-600" },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.label}</p>
            <p className={`mt-1 text-2xl font-bold tabular-nums ${item.tone}`}>{item.value}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-end gap-2 text-xs text-slate-500 dark:text-slate-400">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={showDemo}
            onChange={(e) => setShowDemo(e.target.checked)}
            className="rounded border-slate-300 text-brand-800 focus:ring-brand-600"
          />
          Show seeded/demo schools
        </label>
      </div>

      {conflict && (
        <div
          role="status"
          className="p-4 bg-warning-50 border border-warning-500/25 text-warning-700 text-sm rounded-xl flex flex-wrap items-center justify-between gap-3"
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

      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <input
            type="search"
            className="input-field max-w-xs"
            placeholder="Search by school, subdomain, or county…"
            aria-label="Search schools"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="segmented-control flex-wrap" role="group" aria-label="Filter schools by status">
            {([
              { id: "ALL", label: `All (${countByStatus.ALL})` },
              { id: "ACTIVE", label: `Active (${countByStatus.ACTIVE})` },
              { id: "GRACE_PERIOD", label: `Grace (${countByStatus.GRACE_PERIOD})` },
              { id: "SUSPENDED", label: `Suspended (${countByStatus.SUSPENDED})` },
              { id: "ARCHIVED", label: `Archived (${countByStatus.ARCHIVED})` },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`segmented-tab ${
                  statusFilter === item.id ? "segmented-tab-active" : "segmented-tab-idle"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <DataTable
          embedded
          pageSize={25}
          data={filtered}
          columns={[
            {
              key: "school_name",
              header: "School",
              render: (row: Tenant) => (
                <div>
                  <Link
                    to={`/platform/tenants/${row.tenant_id}`}
                    className="font-medium text-slate-900 dark:text-slate-100 hover:text-brand-800 hover:underline block"
                  >
                    {row.school_name}
                  </Link>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{row.county || "Kenya"}</span>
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
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1 gap-2">
                      <span>{prog.label}</span>
                      <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">{prog.percent}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          prog.variant === "success"
                            ? "bg-success-500"
                            : prog.variant === "info"
                              ? "bg-brand-800"
                              : prog.variant === "warning"
                                ? "bg-warning-500"
                                : "bg-slate-300 dark:bg-slate-600"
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
                const archived = st === "ARCHIVED";
                return (
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/platform/tenants/${row.tenant_id}`)}
                    >
                      Open
                    </Button>
                    {!archived ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => navigate(`/platform/tenants/${row.tenant_id}/setup`)}
                        >
                          Setup
                        </Button>
                        <Button
                          size="sm"
                          variant={nextStatus === "SUSPENDED" ? "danger-outline" : "primary"}
                          onClick={() =>
                            setPendingAction({
                              tenantId: row.tenant_id,
                              schoolName: row.school_name || row.subdomain || "",
                              subdomain: row.subdomain || row.tenant_id,
                              learners: Number(row.learners ?? 0),
                              currentStatus: st,
                              nextStatus,
                            })
                          }
                        >
                          {st === "SUSPENDED" ? "Activate" : "Suspend"}
                        </Button>
                      </>
                    ) : (
                      <span className="text-xs text-slate-500 dark:text-slate-400 self-center">
                        Open to restore or purge
                      </span>
                    )}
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
        open={purgeOpen}
        onClose={() => setPurgeOpen(false)}
        onConfirm={handlePurgeAll}
        loading={purging}
        variant="danger"
        requireTypedMatch="PURGE"
        title="Purge all non-platform schools?"
        description="This permanently deletes every non-platform school, all of its tenant data, and its audit rows. Platform schools are kept."
        consequence="This cannot be undone."
        confirmLabel="Purge all"
      />

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        onConfirm={handleConfirmToggle}
        loading={updating}
        variant={pendingAction?.nextStatus === "SUSPENDED" ? "danger" : "primary"}
        requireTypedMatch={
          pendingAction?.nextStatus === "SUSPENDED" ? pendingAction.subdomain : undefined
        }
        title={
          pendingAction?.nextStatus === "SUSPENDED"
            ? `Suspend ${pendingAction.schoolName}?`
            : `Activate ${pendingAction?.schoolName}?`
        }
        description={
          pendingAction?.nextStatus === "SUSPENDED"
            ? `Every user at this school (${pendingAction.learners.toLocaleString()} learner record${pendingAction.learners === 1 ? "" : "s"}, staff, and parents) will be locked out until reactivated.`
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

import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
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
import { Tenant } from "../../lib/types";

export default function TenantRegistryPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "SUSPENDED">("ALL");
  const [pendingAction, setPendingAction] = useState<{
    tenantId: string;
    schoolName: string;
    currentStatus: string;
    nextStatus: "ACTIVE" | "SUSPENDED";
  } | null>(null);
  const [updating, setUpdating] = useState(false);

  const fetchTenants = () => {
    setState("loading");
    api
      .get("/platform/tenants")
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
        setTenants(list);
        setState("content");
      })
      .catch(() => {
        setState("error");
      });
  };

  useEffect(() => {
    fetchTenants();
  }, []);

  const handleConfirmToggle = async () => {
    if (!pendingAction) return;
    setUpdating(true);
    try {
      await api.put(`/platform/tenants/${pendingAction.tenantId}/status`, { status: pendingAction.nextStatus });
      toast(
        pendingAction.nextStatus === "SUSPENDED"
          ? `${pendingAction.schoolName} has been suspended.`
          : `${pendingAction.schoolName} is now active.`,
        {
          title: pendingAction.nextStatus === "SUSPENDED" ? "School suspended" : "School activated",
          type: pendingAction.nextStatus === "SUSPENDED" ? "warning" : "success",
        },
      );
      setPendingAction(null);
      fetchTenants();
    } catch {
      toast("Failed to update school status.", { type: "error" });
    } finally {
      setUpdating(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Unable to load registered schools."
        onRetry={fetchTenants}
      />
    );
  }

  const filtered = tenants.filter((row) => {
    const matchesSearch =
      !search.trim() ||
      String(row.school_name || "").toLowerCase().includes(search.toLowerCase()) ||
      String(row.subdomain || "").toLowerCase().includes(search.toLowerCase()) ||
      String(row.county || "").toLowerCase().includes(search.toLowerCase());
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
            Review onboarding progress, launch school setup, or suspend/reinstate licences.
          </p>
        </div>
        <Button size="sm" onClick={() => navigate("/platform/tenants/onboarding")}>
          Onboard New School
        </Button>
      </div>

      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            className="input-field max-w-xs"
            placeholder="Search by school, subdomain, or county…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="flex items-center gap-1.5">
            {(["ALL", "ACTIVE", "SUSPENDED"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border ${
                  statusFilter === st
                    ? "bg-brand-800 text-white border-brand-800"
                    : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                }`}
              >
                {st}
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
              render: (row: Tenant) => <span className="font-mono tabular-nums">{row.learners ?? 0}</span>,
            },
            {
              key: "onboarding_status",
              header: "Setup",
              render: (row: Tenant) => (
                <span className="text-xs text-slate-600">
                  {row.onboarding_status || "ACTIVE"}
                  {row.onboarding_step ? ` · ${row.onboarding_step}` : ""}
                </span>
              ),
            },
            {
              key: "status",
              header: t("status"),
              render: (row: Tenant) => {
                const st = row.status || "ACTIVE";
                return (
                  <Badge variant={st === "ACTIVE" ? "success" : st === "SUSPENDED" ? "danger" : "warning"}>
                    {st}
                  </Badge>
                );
              },
            },
            {
              key: "actions",
              header: t("actions"),
              render: (row: Tenant) => {
                const st = row.status || "ACTIVE";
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
          emptyMessage="No schools match the current search or filter."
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

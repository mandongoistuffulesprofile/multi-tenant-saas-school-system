import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Activity, Building2, CreditCard, KeyRound, ShieldAlert } from "lucide-react";
import Card, { KPIStatCard, KPIStrip } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ViewState, { StaleBanner } from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import { useToast } from "../../components/toast/ToastProvider";
import { api } from "../../lib/api";
import {
  formatKESCompact,
  formatShortDateTime,
  isPlatformInternalTenant,
  platformStatusLabel,
  platformStatusTone,
  sumTermlyRevenue,
} from "../../lib/platform";
import {
  Tenant,
  TenantUsage,
  Plan,
  Subscription,
  IntegrationHealth,
  IntegrationPingResult,
} from "../../lib/types";

type AssistanceRequest = {
  request_id: string;
  user_id: string;
  identifier: string;
  email: string;
  phone: string;
  tenant_id: string;
  school_name: string;
  note: string;
  status: "PENDING" | "RESOLVED" | string;
  created_at: string;
  resolved_at?: string;
  resolution_method?: string;
};

type IntegrationRow = {
  name: string;
  status: string;
  rate: string;
  lag: string;
};

function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } } };
  return e?.response?.data?.message || fallback;
}

interface IssuedCode {
  code: string;
  expires_at: string;
  expires_in_minutes: number;
  identifier: string;
  user_id: string;
  message: string;
}

export default function OperationsCentrePage() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const [state, setState] = useState<"loading" | "content" | "error" | "forbidden">("loading");
  const [stale, setStale] = useState(false);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [usage, setUsage] = useState<TenantUsage[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [health, setHealth] = useState<IntegrationHealth[]>([]);

  const [assistance, setAssistance] = useState<AssistanceRequest[]>([]);
  const [pendingHelp, setPendingHelp] = useState(0);
  const [assistFilter, setAssistFilter] = useState<"ALL" | "PENDING" | "RESOLVED">("ALL");
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [lookup, setLookup] = useState("");
  const [assistError, setAssistError] = useState("");
  const [copied, setCopied] = useState(false);
  const [pinging, setPinging] = useState<string | null>(null);

  const [confirmReset, setConfirmReset] = useState<{
    mode: "request" | "identifier";
    requestId?: string;
    identifier: string;
    schoolName?: string;
  } | null>(null);

  const refreshAssistance = useCallback(async () => {
    try {
      const response = await api.get("/platform/password-assistance");
      setAssistance(Array.isArray(response.data?.requests) ? response.data.requests : []);
      setPendingHelp(Number(response.data?.pending) || 0);
    } catch {
      /* secondary polling fails silently */
    }
  }, []);

  const loadAll = useCallback(async () => {
    setState("loading");
    const results = await Promise.allSettled([
      api.get<Tenant[]>("/platform/tenants"),
      api.get<TenantUsage[]>("/platform/usage"),
      api.get<Plan[]>("/platform/plans"),
      api.get<Subscription[]>("/platform/subscriptions"),
      api.get<IntegrationHealth[]>("/platform/integrations"),
    ]);

    const anyFulfilled = results.some((r) => r.status === "fulfilled");
    if (!anyFulfilled) {
      // A role that may not read the platform must be told that, not handed a
      // generic failure it will retry forever.
      const refused = results.some(
        (r) =>
          r.status === "rejected" &&
          [401, 403].includes(
            (r.reason as { response?: { status?: number } })?.response?.status ?? 0,
          ),
      );
      setState(refused ? "forbidden" : "error");
      return;
    }

    if (results[0].status === "fulfilled") setTenants(Array.isArray(results[0].value.data) ? results[0].value.data : []);
    if (results[1].status === "fulfilled") setUsage(Array.isArray(results[1].value.data) ? results[1].value.data : []);
    if (results[2].status === "fulfilled") setPlans(Array.isArray(results[2].value.data) ? results[2].value.data : []);
    if (results[3].status === "fulfilled") setSubs(Array.isArray(results[3].value.data) ? results[3].value.data : []);
    if (results[4].status === "fulfilled") setHealth(Array.isArray(results[4].value.data) ? results[4].value.data : []);
    // Some panels failed: keep the good ones and say the picture is partial.
    setStale(results.some((r) => r.status === "rejected"));
    setState("content");
  }, []);

  useEffect(() => {
    void loadAll();
    void refreshAssistance();
    const poll = setInterval(() => void refreshAssistance(), 30000);
    return () => clearInterval(poll);
  }, [loadAll, refreshAssistance]);

  const executeIssueCode = async () => {
    if (!confirmReset) return;
    setAssistError("");
    setIssuing(true);
    try {
      const response =
        confirmReset.mode === "request" && confirmReset.requestId
          ? await api.post(`/platform/password-assistance/${confirmReset.requestId}/code`)
          : await api.post("/platform/password-reset-codes", { identifier: confirmReset.identifier });
      setIssued(response.data as IssuedCode);
      setCopied(false);
      if (confirmReset.mode === "identifier") setLookup("");
      toast(`Issued 15-minute reset code for ${confirmReset.identifier}.`, {
        title: "Support code generated",
        type: "success",
      });
      setConfirmReset(null);
      await refreshAssistance();
    } catch (err) {
      setAssistError(apiErrorMessage(err, "Could not issue a reset code."));
      setConfirmReset(null);
    } finally {
      setIssuing(false);
    }
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAssistError("");
    if (!lookup.trim()) {
      setAssistError("Enter the user's email address or phone number.");
      return;
    }
    setConfirmReset({ mode: "identifier", identifier: lookup.trim() });
  };

  const pingGateway = async (name: string) => {
    setPinging(name);
    try {
      const res = await api.post<IntegrationPingResult>("/platform/integrations/ping", { name });
      toast(
        res.data?.note ||
          `Platform check passed for ${name} in ${res.data?.latency_ms ?? 0} ms. This does not call the provider.`,
        {
          title: "Platform check passed",
          type: "success",
        },
      );
    } catch {
      toast(`Platform check failed for ${name}.`, { type: "error" });
    } finally {
      setPinging(null);
    }
  };

  const copyCode = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* manual copy available */
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "forbidden") return <ViewState state="forbidden" onDismiss={() => history.back()} />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Unable to load platform operations metrics."
        onRetry={() => void loadAll()}
      />
    );
  }

  const internalTenantIds = new Set(
    tenants.filter((item) => isPlatformInternalTenant(item)).map((item) => item.tenant_id),
  );
  const schoolTenants = tenants.filter((item) => !internalTenantIds.has(item.tenant_id));
  const activeTenants = schoolTenants.filter((item) => item.status === "ACTIVE").length;
  const termlyRevenue = sumTermlyRevenue(subs, plans, internalTenantIds);
  const healthy = health.filter((h) => h.status === "healthy").length;
  const alerts = health.filter((h) => h.status === "down" || h.status === "degraded").length;
  const apiSuccess = healthy + alerts > 0 ? Math.round((healthy / (healthy + alerts)) * 100) : null;
  const latestUsage = usage[0];
  const pendingCount = assistance.filter((r) => r.status === "PENDING").length;
  const resolvedCount = assistance.filter((r) => r.status === "RESOLVED").length;
  const filteredAssistance = assistance.filter((r) => assistFilter === "ALL" || r.status === assistFilter);
  const healthRows: IntegrationRow[] = health.map((h) => ({
    name: h.name,
    status: h.status,
    rate: h.success_rate != null ? `${h.success_rate}%` : "—",
    lag: h.callback_lag ?? "—",
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">{t("saas.operations")}</h1>
          <p className="text-caption mt-1">
            Gateway health, platform usage, and staff password assistance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/platform/desk"
            className="inline-flex items-center rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 transition-colors"
          >
            Tenant registry
          </Link>
          <Button size="sm" variant="secondary" onClick={() => void loadAll()}>
            Refresh
          </Button>
        </div>
      </div>

      {stale && (
        <StaleBanner
          message="Some panels did not answer. The figures below may be out of date."
          onRetry={() => void loadAll()}
        />
      )}

      {pendingHelp > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-xl border border-warning/25 bg-warning-50 px-4 py-3 text-sm text-warning-700"
        >
          <Badge variant="warning" className="mt-0.5 tabular-nums">
            {pendingHelp} pending
          </Badge>
          <div>
            <strong className="font-semibold">
              {pendingHelp} user{pendingHelp === 1 ? "" : "s"} requested password help.
            </strong>{" "}
            Call the school's official phone line to confirm identity before generating a one-time code below.
          </div>
        </div>
      )}

      <KPIStrip columns={5}>
        <KPIStatCard
          bare
          title="Active schools"
          value={activeTenants}
          tone={schoolTenants.length > 0 && activeTenants === schoolTenants.length ? "success" : "default"}
          progress={schoolTenants.length > 0 ? Math.round((activeTenants / schoolTenants.length) * 100) : null}
          footnote={`of ${schoolTenants.length} registered`}
          icon={Building2}
          to="/platform/tenants"
        />
        <KPIStatCard
          bare
          title="API success rate"
          value={apiSuccess != null ? `${apiSuccess}%` : "—"}
          tone={apiSuccess == null ? "default" : apiSuccess >= 95 ? "success" : "warning"}
          progress={apiSuccess}
          footnote={
            apiSuccess == null
              ? "No traffic yet"
              : `${healthy} of ${healthy + alerts} healthy`
          }
          icon={Activity}
          to="/platform/integrations"
        />
        <KPIStatCard
          bare
          title="Termly revenue"
          value={formatKESCompact(termlyRevenue)}
          subtitle="/term"
          trend={(() => {
            const pastDue = subs.filter(
              (s) => !internalTenantIds.has(s.tenant_id) && String(s.status || "").toUpperCase() === "PAST_DUE",
            ).length;
            return pastDue > 0
              ? { label: "past due", value: pastDue, positive: false }
              : undefined;
          })()}
          icon={CreditCard}
          to="/platform/subscriptions"
        />
        <KPIStatCard
          bare
          title="Gateway alerts"
          value={alerts}
          tone={alerts > 0 ? "warning" : healthy > 0 ? "success" : "default"}
          trend={
            alerts > 0
              ? { label: "degraded", value: alerts, positive: false }
              : healthy > 0
                ? { label: "healthy", value: healthy, positive: true, direction: "flat" }
                : undefined
          }
          icon={ShieldAlert}
          to="/platform/integrations"
        />
        <KPIStatCard
          bare
          title="Password help"
          value={pendingHelp}
          tone={pendingHelp > 0 ? "warning" : "default"}
          trend={
            pendingHelp > 0
              ? { label: "pending", value: pendingHelp, positive: false }
              : { label: "queue clear", value: 0, positive: true, direction: "flat" }
          }
          icon={KeyRound}
        />
      </KPIStrip>

      {(() => {
        const incompleteSchools = schoolTenants.filter(
          (item) => String(item.onboarding_status || "").toUpperCase() !== "COMPLETE" &&
            String(item.onboarding_status || "").toUpperCase() !== "ACTIVE" &&
            String(item.onboarding_step || "").toUpperCase() !== "DONE",
        );
        const pastDueSubs = subs.filter(
          (s) => !internalTenantIds.has(s.tenant_id) && String(s.status || "").toUpperCase() === "PAST_DUE",
        );
        const degradedGateways = health.filter(
          (h) => h.status === "down" || h.status === "degraded",
        );

        type AttentionItem = {
          id: string;
          label: string;
          detail: string;
          badge: string;
          variant: "danger" | "warning" | "info";
          to?: string;
          actionLabel: string;
        };

        const items: AttentionItem[] = [];
        for (const gw of degradedGateways) {
          items.push({
            id: `gw-${gw.name}`,
            label: `${gw.name} gateway`,
            detail: gw.callback_lag ? `Callback lag: ${gw.callback_lag}` : "Check provider connectivity.",
            badge: platformStatusLabel(gw.status),
            variant: gw.status === "down" ? "danger" : "warning",
            to: "/platform/integrations",
            actionLabel: "Inspect",
          });
        }
        if (pastDueSubs.length > 0) {
          items.push({
            id: "subs-past-due",
            label: `${pastDueSubs.length} past-due subscription${pastDueSubs.length === 1 ? "" : "s"}`,
            detail: "Review overdue schools and send payment reminders.",
            badge: "Billing",
            variant: "warning",
            to: "/platform/subscriptions",
            actionLabel: "Review",
          });
        }
        for (const school of incompleteSchools.slice(0, 3)) {
          items.push({
            id: `setup-${school.tenant_id}`,
            label: school.school_name || school.subdomain || "School setup",
            detail: "Onboarding has not been completed yet.",
            badge: "Setup",
            variant: "info",
            to: `/platform/tenants/${school.tenant_id}/setup`,
            actionLabel: "Resume",
          });
        }

        if (items.length === 0) return null;

        return (
          <Card padded={false}>
            <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
              <h2 className="text-heading">Needs attention</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{items.length} item{items.length === 1 ? "" : "s"}</span>
            </div>
            <ul className="divide-y divide-slate-100">
              {items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate">{item.label}</span>
                      <Badge variant={item.variant}>{item.badge}</Badge>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.detail}</p>
                  </div>
                  {item.to && (
                    <Link
                      to={item.to}
                      className="text-xs font-medium text-brand-800 hover:underline whitespace-nowrap"
                    >
                      {item.actionLabel}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        );
      })()}

      {latestUsage && (
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <h2 className="text-heading">Usage snapshot</h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{latestUsage.period_month}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-slate-200">
            <div className="px-5 py-3.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">Learners synced</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {Number(latestUsage.active_learners ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="px-5 py-3.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">SMS dispatched</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {Number(latestUsage.sms_sent ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="px-5 py-3.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">Assessments saved</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {Number(latestUsage.assessments_recorded ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="px-5 py-3.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">Payments processed</span>
              <span className="mt-1 block text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {Number(latestUsage.payments_processed ?? 0).toLocaleString()}
              </span>
            </div>
          </div>
        </Card>
      )}

      <Card padded={false}>
        <div className="px-5 py-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-heading">Password assistance</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Last resort when a user cannot answer security questions. Verify identity by phone before issuing a code.
              </p>
            </div>
            <div className="segmented-control" role="group" aria-label="Filter password assistance requests">
              {([
                { id: "ALL", label: `All (${assistance.length})` },
                { id: "PENDING", label: `Pending (${pendingCount})` },
                { id: "RESOLVED", label: `Resolved (${resolvedCount})` },
              ] as const).map((flt) => (
                <button
                  key={flt.id}
                  type="button"
                  onClick={() => setAssistFilter(flt.id)}
                  className={`segmented-tab ${
                    assistFilter === flt.id ? "segmented-tab-active" : "segmented-tab-idle"
                  }`}
                >
                  {flt.label}
                </button>
              ))}
            </div>
          </div>

          {assistError && (
            <p className="text-sm text-danger" role="alert">
              {assistError}
            </p>
          )}

          {issued && (
            <div className="rounded-lg border border-success/25 bg-success-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">One-time reset code for {issued.identifier}</p>
                  <p className="mt-1 font-mono text-2xl tracking-[0.2em] text-success">{issued.code}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={copyCode}>
                    {copied ? "Copied" : "Copy code"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setIssued(null)}>
                    Done
                  </Button>
                </div>
              </div>
              <p className="mt-2.5 text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                Share only with the verified staff member. Expires in {issued.expires_in_minutes} minutes (
                {new Date(issued.expires_at).toLocaleTimeString()}) and works once.
              </p>
            </div>
          )}

          <form onSubmit={handleLookupSubmit} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              className="input-field sm:flex-1"
              placeholder="Issue a code directly by email or Kenyan phone number"
              aria-label="User email or phone number"
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={issuing}>
              Issue support code
            </Button>
          </form>
        </div>

        <DataTable
          embedded
          data={filteredAssistance}
          columns={[
            { key: "identifier", header: "User" },
            {
              key: "school_name",
              header: "School",
              render: (row: AssistanceRequest) => row.school_name || row.tenant_id || "—",
            },
            {
              key: "note",
              header: "Request",
              render: (row: AssistanceRequest) => <span className="line-clamp-2 max-w-xs">{row.note || "—"}</span>,
            },
            {
              key: "status",
              header: t("status"),
              render: (row: AssistanceRequest) => (
                <Badge variant={platformStatusTone(row.status)}>{platformStatusLabel(row.status)}</Badge>
              ),
            },
            {
              key: "created_at",
              header: "Requested",
              render: (row: AssistanceRequest) => formatShortDateTime(row.created_at),
            },
            {
              key: "action",
              header: "",
              sortable: false,
              render: (row: AssistanceRequest) =>
                row.status === "PENDING" ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      setConfirmReset({
                        mode: "request",
                        requestId: row.request_id,
                        identifier: row.identifier,
                        schoolName: row.school_name,
                      })
                    }
                  >
                    Issue code
                  </Button>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">{row.resolution_method || "Resolved"}</span>
                ),
            },
          ]}
          emptyKind={assistFilter === "ALL" ? "first-use" : "no-results"}
          emptyMessage={
            assistFilter === "ALL"
              ? "No password help requests yet."
              : `No ${assistFilter.toLowerCase()} password help requests.`
          }
          emptyDescription={
            assistFilter === "ALL"
              ? "Requests appear here when a school staff member cannot answer their security questions."
              : "Switch filters to see other password help requests."
          }
          keyField="request_id"
        />
      </Card>

      <Card padded={false}>
        <div className="flex items-center justify-between gap-2 px-5 py-3.5">
          <h2 className="text-heading">Integration health</h2>
          <Link to="/platform/integrations" className="text-xs font-medium text-brand-800 hover:underline">
            View details
          </Link>
        </div>
        <DataTable
          embedded
          data={healthRows}
          columns={[
            { key: "name", header: t("name") },
            {
              key: "status",
              header: t("status"),
              render: (row: IntegrationRow) => (
                <Badge variant={platformStatusTone(row.status)}>
                  {platformStatusLabel(row.status)}
                </Badge>
              ),
            },
            { key: "rate", header: t("saas.success_rate") },
            { key: "lag", header: t("saas.callback_lag") },
            {
              key: "ping",
              header: "Check",
              sortable: false,
              render: (row: IntegrationRow) => (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={pinging === row.name}
                  onClick={() => void pingGateway(row.name)}
                >
                  Test Ping
                </Button>
              ),
            },
          ]}
          emptyMessage="No gateways registered."
          emptyDescription="Payment and SMS gateways will appear once configured."
          keyField="name"
        />
      </Card>

      <ConfirmDialog
        open={Boolean(confirmReset)}
        onClose={() => setConfirmReset(null)}
        onConfirm={executeIssueCode}
        loading={issuing}
        variant="warning"
        title="Verify identity before issuing reset code"
        description={`Confirm you have verified ${confirmReset?.identifier}${
          confirmReset?.schoolName ? ` (${confirmReset.schoolName})` : ""
        } via the school's registered phone line.`}
        consequence="A single-use 15-minute reset code will be generated immediately and logged in the platform security audit."
        confirmLabel="Generate Reset Code"
      />
    </div>
  );
}

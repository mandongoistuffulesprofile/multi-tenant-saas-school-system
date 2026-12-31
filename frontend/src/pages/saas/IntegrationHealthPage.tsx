import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, AlertTriangle, HelpCircle } from "lucide-react";
import { api } from "../../lib/api";
import { platformStatusLabel, platformStatusTone } from "../../lib/platform";
import { useToast } from "../../components/toast/ToastProvider";
import Card, { KPIStatCard, KPIStrip } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import type { IntegrationHealth, IntegrationPingResult } from "../../lib/types";

export default function IntegrationHealthPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [integrations, setIntegrations] = useState<IntegrationHealth[]>([]);
  const [pinging, setPinging] = useState<string | null>(null);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setState("loading");
    try {
      const r = await api.get<IntegrationHealth[]>("/platform/integrations");
      setIntegrations(Array.isArray(r.data) ? r.data : []);
      setState("content");
    } catch {
      if (showSpinner) setState("error");
      else toast("Could not refresh integration health.", { type: "error" });
    }
  }, [toast]);

  useEffect(() => {
    void load(true);
  }, [load]);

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

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Failed to load integration health."
        onRetry={() => void load(true)}
      />
    );
  }

  const healthyCount = integrations.filter((i) => i.status === "healthy").length;
  const issueCount = integrations.filter((i) => i.status === "degraded" || i.status === "down").length;
  const configuredCount = integrations.filter((i) => i.status === "configured").length;
  const unconfiguredCount = integrations.filter((i) => i.status === "unconfigured").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">{t("saas.integrations")}</h1>
          <p className="text-caption mt-1">
            What the platform can verify from its configuration and database. Provider APIs are not polled.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void load(false)}>
          Refresh
        </Button>
      </div>

      <KPIStrip columns={4}>
        <KPIStatCard
          bare
          title="Healthy"
          value={healthyCount}
          tone={integrations.length > 0 && issueCount === 0 && healthyCount > 0 ? "success" : "default"}
          progress={
            healthyCount + issueCount > 0
              ? Math.round((healthyCount / (healthyCount + issueCount)) * 100)
              : null
          }
          footnote={`of ${healthyCount + issueCount} active gateways`}
          icon={CheckCircle2}
        />
        <KPIStatCard
          bare
          title="Degraded / down"
          value={issueCount}
          tone={issueCount > 0 ? "warning" : "default"}
          trend={
            issueCount > 0
              ? { label: "needs attention", value: issueCount, positive: false }
              : { label: "incidents", value: 0, positive: true, direction: "flat" }
          }
          icon={AlertTriangle}
        />
        <KPIStatCard
          bare
          title="Configured"
          value={configuredCount}
          footnote="credentials or channels set; not live-checked"
          icon={CheckCircle2}
        />
        <KPIStatCard
          bare
          title="Not configured"
          value={unconfiguredCount}
          footnote={`of ${integrations.length} total`}
          icon={HelpCircle}
        />
      </KPIStrip>

      <Card padded={false}>
        <div className="px-5 py-3.5">
          <h2 className="text-heading">Registered gateways</h2>
        </div>
        <DataTable
          embedded
          data={integrations}
          columns={[
            {
              key: "name",
              header: t("name"),
              render: (row: IntegrationHealth) => (
                <div>
                  <div>{row.name}</div>
                  {row.detail && <div className="text-xs text-slate-500 dark:text-slate-400">{row.detail}</div>}
                </div>
              ),
            },
            { key: "channel", header: t("saas.channel"), render: (row: IntegrationHealth) => row.channel || "—" },
            {
              key: "status",
              header: t("status"),
              render: (row: IntegrationHealth) => (
                <Badge variant={platformStatusTone(row.status)}>
                  {platformStatusLabel(row.status)}
                </Badge>
              ),
            },
            {
              key: "success_rate",
              header: t("saas.success_rate"),
              render: (row: IntegrationHealth) => (row.success_rate != null ? `${row.success_rate}%` : "—"),
            },
            {
              key: "callback_lag",
              header: t("saas.callback_lag"),
              render: (row: IntegrationHealth) => row.callback_lag || "—",
            },
            {
              key: "queue_depth",
              header: t("saas.queue_depth"),
              render: (row: IntegrationHealth) => (row.queue_depth != null ? row.queue_depth : "—"),
            },
            {
              key: "action",
              header: "Check",
              sortable: false,
              render: (row: IntegrationHealth) => (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={pinging === row.name}
                  disabled={row.status === "unconfigured" || row.status === "manual"}
                  onClick={() => void pingGateway(row.name)}
                >
                  Test Ping
                </Button>
              ),
            },
          ]}
          emptyMessage="No integrations registered."
          emptyDescription="Payment, SMS, and KNEC gateways will appear here once configured."
          keyField="name"
        />
      </Card>
    </div>
  );
}

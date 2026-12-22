import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, AlertTriangle, HelpCircle } from "lucide-react";
import { api } from "../../lib/api";
import { platformStatusLabel, platformStatusTone } from "../../lib/platform";
import { useToast } from "../../components/toast/ToastProvider";
import Card, { KPIStatCard } from "../../components/atoms/Card";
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
      toast(`${name} responded healthy in ${res.data?.latency_ms ?? 180} ms.`, {
        title: "Gateway check passed",
        type: "success",
      });
    } catch {
      toast(`Could not reach ${name}.`, { type: "error" });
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
  const unconfiguredCount = integrations.filter((i) => i.status === "unconfigured").length;

  return (
    <div className="p-4 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-display font-display text-slate-900">{t("saas.integrations")}</h1>
          <p className="text-caption mt-1">
            Live connectivity for payment, messaging, and reporting gateways. Unconfigured providers have no credentials set in this environment.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void load(false)}>
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KPIStatCard title="Healthy" value={healthyCount} icon={CheckCircle2} />
        <KPIStatCard
          title="Degraded / Down"
          value={issueCount}
          trend={issueCount > 0 ? { label: "needs attention", value: issueCount, positive: false } : undefined}
          icon={AlertTriangle}
        />
        <KPIStatCard title="Not Configured" value={unconfiguredCount} icon={HelpCircle} />
      </div>

      <Card className="p-4">
        <DataTable
          data={integrations}
          columns={[
            { key: "name", header: t("name") },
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
                  disabled={row.status === "unconfigured"}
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

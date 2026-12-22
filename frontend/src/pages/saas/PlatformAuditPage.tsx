import { api } from "../../lib/api";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Card from "../../components/atoms/Card";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import EventsLog, { fetchPlatformEvents, type EventRow } from "../../components/organisms/EventsLog";
import Input from "../../components/atoms/Input";
import { formatAuditNarrative } from "../../lib/auditNarrative";
import { formatShortDateTime } from "../../lib/platform";

type View = "trail" | "live";

type PlatformAuditRow = EventRow & { user_agent?: string };

export default function PlatformAuditPage() {
  const { t } = useTranslation();
  const [view, setView] = useState<View>("trail");
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [logs, setLogs] = useState<PlatformAuditRow[]>([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let alive = true;
    api
      .get<PlatformAuditRow[]>("/platform/audit")
      .then((r) => {
        if (!alive) return;
        setLogs(Array.isArray(r.data) ? r.data : []);
        setState("content");
      })
      .catch(() => alive && setState("error"));
    return () => { alive = false; };
  }, []);

  const filtered = logs.filter((l) =>
    formatAuditNarrative(l).toLowerCase().includes(search.toLowerCase()) ||
    (l.tenant_id || "").toString().toLowerCase().includes(search.toLowerCase())
  );

  // EventsLog owns its own fetching, polling and error state; the page only has
  // to hand it the same endpoint this page already reads.
  const fetchEvents = useCallback(
    (params: { limit: number; offset: number; signal: AbortSignal }) =>
      fetchPlatformEvents(params, api),
    [],
  );

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display font-display text-slate-900">{t("saas.audit")}</h1>
          <p className="text-caption mt-1">
            Review operator actions, school status changes, and live system events across Termly.
          </p>
        </div>

        <div role="tablist" aria-label={t("saas.audit")} className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1">
          {([
            { id: "trail", label: t("saas.audit_trail") },
            { id: "live", label: t("saas.live_events") },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              role="tab"
              type="button"
              id={`audit-tab-${tab.id}`}
              aria-selected={view === tab.id}
              aria-controls={`audit-panel-${tab.id}`}
              onClick={() => setView(tab.id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 ${
                view === tab.id ? "bg-brand-800 text-white" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {view === "trail" ? (
        <div role="tabpanel" id="audit-panel-trail" aria-labelledby="audit-tab-trail">
          {state === "loading" ? (
            <ViewState state="loading" />
          ) : state === "error" ? (
            <ViewState state="error" message={t("saas.audit_load_failed")} />
          ) : (
            <Card className="p-4 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="search"
                  placeholder={t("saas.search_audit")}
                  aria-label={t("saas.search_audit")}
                  value={search}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                  className="max-w-sm"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="text-xs font-medium text-brand-800 hover:underline px-2 py-1"
                  >
                    Clear search
                  </button>
                )}
              </div>
              <DataTable
                data={filtered}
                columns={[
                  {
                    key: "accessed_at",
                    header: t("common.timestamp"),
                    render: (row: PlatformAuditRow) => formatShortDateTime(row.accessed_at),
                  },
                  {
                    key: "narrative",
                    header: t("common.audit_what_happened"),
                    render: (row: PlatformAuditRow) => formatAuditNarrative(row),
                  },
                  {
                    key: "tenant_id",
                    header: t("common.audit_school"),
                    render: (row: PlatformAuditRow) => row.tenant_code || row.tenant_id || "—",
                  },
                  { key: "ip_address", header: t("common.audit_source_ip") },
                ]}
                expandable={(row: PlatformAuditRow) => (
                  <div className="text-xs space-y-1 font-mono">
                    <div><b>{t("common.audit_record")}:</b> {row.resource_type} / {row.resource_id}</div>
                    <div><b>{t("common.audit_source_ip")}:</b> {row.ip_address}</div>
                    {row.user_agent && <div><b>User agent:</b> {row.user_agent}</div>}
                  </div>
                )}
                emptyKind={search.trim() ? "no-results" : "first-use"}
                emptyMessage={t("common.no_audit_logs")}
                keyField="log_id"
              />
            </Card>
          )}
        </div>
      ) : (
        <div role="tabpanel" id="audit-panel-live" aria-labelledby="audit-tab-live">
          <EventsLog
            fetchPage={fetchEvents}
            title={t("saas.live_events")}
            subtitle={t("saas.live_events_subtitle")}
          />
        </div>
      )}
    </div>
  );
}

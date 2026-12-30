import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../lib/authStore";
import Button from "../../components/atoms/Button";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import { api } from "../../lib/api";
import {
  getQueue,
  queueCount,
  syncNow,
  isSyncing,
  onSyncChange,
  retryQueuedOp,
  discardQueuedOp,
  isDeviceRevoked,
  clearDeviceRevoked,
} from "../../lib/sync";
import { QueuedOp } from "../../lib/offline";

type Conflict = {
  conflict_id: string;
  entity_type: string;
  entity_id: string;
  client_version: number;
  server_version: number;
  client_values?: Record<string, unknown>;
  server_values?: Record<string, unknown>;
  resolved: boolean;
  created_at: string;
};

function ValueList({ title, values }: { title: string; values?: Record<string, unknown> }) {
  const entries = Object.entries(values || {}).filter(([key]) => key !== "deleted");
  return (
    <div className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</p>
      {entries.length === 0 ? (
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">No values</p>
      ) : (
        <dl className="mt-2 space-y-1 text-sm">
          {entries.map(([key, value]) => (
            <div key={key} className="flex flex-wrap gap-x-2">
              <dt className="font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{key.replace(/_/g, " ")}</dt>
              <dd className="break-words text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {value === null || value === undefined || value === ""
                  ? "—"
                  : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export default function SyncCentrePage() {
  const { t } = useTranslation();
  const { tenantId } = useAuthStore();
  const [queue, setQueue] = useState<QueuedOp[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [count, setCount] = useState(0);
  const [syncing, setSyncing] = useState(isSyncing());
  const [revoked, setRevoked] = useState(isDeviceRevoked());
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (tenantId) {
      setQueue(await getQueue(tenantId));
      setCount(await queueCount());
    }
    setSyncing(isSyncing());
    setRevoked(isDeviceRevoked());
    try {
      const { data } = await api.get<Conflict[]>("/sync/conflicts");
      setConflicts(Array.isArray(data) ? data.filter((c) => !c.resolved) : []);
    } catch {
      // offline or forbidden; keep last known list
    }
  }, [tenantId]);

  useEffect(() => {
    void refresh();
    const unsubscribe = onSyncChange(() => {
      void refresh();
    });
    return unsubscribe;
  }, [refresh]);

  const handleSync = async () => {
    setError("");
    await syncNow();
    await refresh();
  };

  const handleRetryDevice = () => {
    clearDeviceRevoked();
    setRevoked(false);
    void handleSync();
  };

  const handleRetryOp = async (id: string) => {
    if (!tenantId) return;
    await retryQueuedOp(tenantId, id);
    await refresh();
  };

  const handleDiscardOp = async (id: string) => {
    if (!tenantId) return;
    if (!window.confirm("Discard this change? It will not be sent to the server.")) return;
    await discardQueuedOp(tenantId, id);
    await refresh();
  };

  const resolveConflict = async (id: string, resolution: "KEEP_MINE" | "KEEP_THEIRS") => {
    setError("");
    try {
      await api.post(`/sync/conflicts/${id}/resolve`, { resolution });
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message || "Could not resolve this conflict. Check your connection and try again.");
    } finally {
      await refresh();
    }
  };

  const deadCount = queue.filter((op) => op.dead_letter).length;

  return (
    <div className="p-4 space-y-4">
      <h1 className="text-display font-display">{t("teacher.sync_centre")}</h1>

      {revoked && (
        <div role="alert" className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-900 dark:text-red-300">
          <p className="font-semibold">This device was revoked by your school.</p>
          <p className="mt-1">
            Queued changes stay on this device. Ask a school administrator to enroll it again, then retry.
          </p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={handleRetryDevice}>
            Try again
          </Button>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-900 dark:text-amber-300">
          {error}
        </div>
      )}

      <Card className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-heading mb-1">{t("teacher.pending_sync")}</h2>
            <p className="text-caption text-muted">
              {t("teacher.changes_waiting", { defaultValue: "Changes waiting to sync to the server" })}
            </p>
            {deadCount > 0 && (
              <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">
                {deadCount} change(s) need attention (retry or discard).
              </p>
            )}
          </div>
          <div className="text-right">
            <div className="text-3xl font-bold text-brand-800 tabular-nums">{count}</div>
            <div className="text-caption text-muted">{t("teacher.items", { defaultValue: "items" })}</div>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Badge variant={syncing ? "warning" : "default"}>
            {syncing ? t("teacher.syncing", { defaultValue: "Syncing…" }) : t("teacher.online", { defaultValue: "Online" })}
          </Badge>
          <Button
            variant="primary"
            onClick={handleSync}
            disabled={syncing || revoked || (count === 0 && conflicts.length === 0)}
            loading={syncing}
          >
            {t("teacher.sync_now", { defaultValue: "Sync Now" })}
          </Button>
        </div>
      </Card>

      <Card className="p-4">
        <h3 className="text-heading mb-3">{t("queue")}</h3>
        {queue.length === 0 ? (
          <p className="text-sm text-muted">{t("no_pending_changes", { defaultValue: "No pending changes" })}</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {queue.map((op) => (
              <li key={op.id} className="py-3 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="min-w-0 text-sm">
                    <div className="flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                      <span>{op.type}</span>
                      <span className="font-mono text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{op.method} {op.endpoint}</span>
                      {op.dead_letter ? (
                        <Badge variant="danger">Needs attention</Badge>
                      ) : op.retries > 0 ? (
                        <Badge variant="warning">Retry {op.retries}</Badge>
                      ) : (
                        <Badge variant="default">Queued</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Created {new Date(op.created_at).toLocaleString()}
                      {op.last_attempt ? ` · Last attempt ${new Date(op.last_attempt).toLocaleString()}` : ""}
                    </p>
                    {op.last_error && <p className="mt-1 text-xs text-red-700 dark:text-red-300">{op.last_error}</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void handleRetryOp(op.id)}>
                      Retry
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void handleDiscardOp(op.id)}>
                      Discard
                    </Button>
                  </div>
                </div>
                <details className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  <summary className="cursor-pointer font-medium text-brand-800">View payload</summary>
                  <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-3 text-xs">
                    {JSON.stringify(op.payload, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h3 className="text-heading mb-3">Conflicts</h3>
        {conflicts.length === 0 ? (
          <p className="text-sm text-muted">No conflicts</p>
        ) : (
          <div className="space-y-3">
            {conflicts.map((c) => (
              <div key={c.conflict_id} className="border rounded-lg p-3 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="text-sm">
                    <div className="font-medium">{c.entity_type}</div>
                    <div className="text-muted">
                      Your version v{c.client_version} · Server version v{c.server_version}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void resolveConflict(c.conflict_id, "KEEP_MINE")}>
                      Keep mine
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void resolveConflict(c.conflict_id, "KEEP_THEIRS")}>
                      Keep server
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col md:flex-row gap-3">
                  <ValueList title="Your change" values={c.client_values} />
                  <ValueList title="Server value" values={c.server_values} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

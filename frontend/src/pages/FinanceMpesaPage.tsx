import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { formatMoney, isPositiveMoney } from "../lib/money";

interface MpesaEvent {
  event_id: string;
  trans_id: string;
  trans_time: string;
  amount: number;
  bill_ref?: string;
  msisdn_masked?: string;
  status: "ALLOCATED" | "SUSPENSE" | "FAILED";
  error?: string;
}

interface MpesaStats {
  total: number;
  allocated: number;
  suspense: number;
  failed: number;
  sync_percent: number;
}

const EMPTY_STATS: MpesaStats = { total: 0, allocated: 0, suspense: 0, failed: 0, sync_percent: 0 };

export default function FinanceMpesaPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const [events, setEvents] = useState<MpesaEvent[]>([]);
  const [stats, setStats] = useState<MpesaStats>(EMPTY_STATS);
  const [learners, setLearners] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(() => searchParams.get("focus") || "");
  const [statusFilter, setStatusFilter] = useState<"" | "SUSPENSE" | "ALLOCATED" | "FAILED">("");
  const [selected, setSelected] = useState<MpesaEvent | null>(null);
  const [learnerID, setLearnerID] = useState("");
  const [resolving, setResolving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    const focusParam = searchParams.get("focus");
    if (focusParam) setSearch(focusParam);
  }, [searchParams]);

  const load = () => {
    setLoading(true);
    api
      .get(`/finance/mpesa/events?t=${Date.now()}`, { headers: { "Cache-Control": "no-cache" } })
      .then((res) => {
        setEvents(Array.isArray(res.data?.events) ? res.data.events : []);
        setStats(res.data?.stats || EMPTY_STATS);
      })
      .catch((err) => {
        toast(err.response?.data?.message || t("mpesa_page.load_failed"), { type: "error" });
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    api
      .get("/learners")
      .then((res) => {
        const rows: any[] = Array.isArray(res.data) ? res.data : [];
        setLearners(
          rows.map((l) => ({
            id: l.learner_id,
            label:
              `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() ||
              l.learner_id,
          })),
        );
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (statusFilter && e.status !== statusFilter) return false;
      if (!q) return true;
      return [e.trans_id, e.bill_ref, e.msisdn_masked].some((v) =>
        (v || "").toLowerCase().includes(q),
      );
    });
  }, [events, search, statusFilter]);

  const resolve = async () => {
    if (!selected || !learnerID) return;
    setResolving(true);
    try {
      const res = await api.patch(`/finance/mpesa/events/${selected.event_id}/resolve`, {
        learner_id: learnerID,
      });
      const allocated = res.data?.allocated_amount;
      toast(
        isPositiveMoney(allocated)
          ? t("mpesa_page.resolved_allocated", {
              ref: selected.trans_id,
              amount: formatMoney(allocated),
            })
          : t("mpesa_page.resolved_on_account", { ref: selected.trans_id }),
        { title: "M-Pesa receipt reconciled", type: "success" },
      );
      setEvents((prev) =>
        prev.map((e) => (e.event_id === selected.event_id ? { ...e, status: "ALLOCATED" } : e)),
      );
      setStats((prev) => ({
        ...prev,
        allocated: prev.allocated + 1,
        suspense: Math.max(0, prev.suspense - 1),
        sync_percent: prev.total > 0 ? Math.round(((prev.allocated + 1) * 100) / prev.total) : 0,
      }));
      setSelected(null);
      setLearnerID("");
      window.setTimeout(load, 300);
    } catch (err: any) {
      toast(err.response?.data?.message || t("mpesa_page.resolve_failed"), { type: "error" });
    } finally {
      setResolving(false);
    }
  };

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">{t("mpesa_page.title")}</h1>
            <p className="text-body">{t("mpesa_page.subtitle")}</p>
          </div>
          <Button variant="secondary" onClick={load}>
            {t("mpesa_page.refresh")}
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card p-4">
            <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">{t("mpesa_page.receipts")}</div>
            <div className="text-2xl font-bold tabular-nums mt-1 text-slate-900 dark:text-slate-100 dark:text-slate-50">{stats.total}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40/70 p-4">
            <div className="text-xs uppercase tracking-wide text-emerald-700 dark:text-emerald-300">{t("mpesa_page.allocated")}</div>
            <div className="text-2xl font-bold tabular-nums mt-1 text-emerald-800 dark:text-emerald-300">{stats.allocated}</div>
          </div>
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40/80 p-4">
            <div className="text-xs uppercase tracking-wide text-amber-800 dark:text-amber-300">{t("mpesa_page.needs_review")}</div>
            <div className="text-2xl font-bold tabular-nums mt-1 text-amber-950 dark:text-amber-300">
              {stats.suspense + stats.failed}
            </div>
          </div>
          <div className="card p-4">
            <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">{t("mpesa_page.synced")}</div>
            <div className="text-2xl font-bold tabular-nums mt-1 text-slate-900 dark:text-slate-100 dark:text-slate-50">{stats.sync_percent}%</div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <Input
            className="sm:max-w-sm"
            placeholder={t("mpesa_page.search_placeholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            {[
              { id: "", label: "All Receipts" },
              { id: "SUSPENSE", label: "Needs Review" },
              { id: "ALLOCATED", label: "Reconciled" },
              { id: "FAILED", label: "Failed" },
            ].map((item) => (
              <button
                key={item.id || "ALL"}
                type="button"
                onClick={() => setStatusFilter(item.id as any)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  statusFilter === item.id
                    ? "border-brand-800 bg-brand-50 text-brand-900"
                    : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <DataTable
            data={filtered}
            keyField="event_id"
            emptyMessage={events.length === 0 ? t("mpesa_page.no_receipts") : t("mpesa_page.no_match")}
            columns={[
              {
                key: "trans_id",
                header: t("mpesa_page.trans_id"),
                render: (e) => <span className="font-mono text-xs">{e.trans_id}</span>,
              },
              {
                key: "trans_time",
                header: t("mpesa_page.received"),
                render: (e) => (e.trans_time ? new Date(e.trans_time).toLocaleString() : "—"),
              },
              {
                key: "amount",
                header: t("mpesa_page.amount"),
                render: (e) => <span className="tabular-nums font-medium">KES {formatMoney(e.amount)}</span>,
              },
              { key: "bill_ref", header: t("mpesa_page.reference"), render: (e) => e.bill_ref || "—" },
              { key: "msisdn_masked", header: t("mpesa_page.phone"), render: (e) => e.msisdn_masked || "—" },
              {
                key: "status",
                header: t("mpesa_page.status"),
                render: (e) => (
                  <Badge
                    variant={
                      e.status === "ALLOCATED"
                        ? "success"
                        : e.status === "FAILED"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {e.status === "SUSPENSE" ? t("mpesa_page.needs_review_badge") : e.status}
                  </Badge>
                ),
              },
              {
                key: "event_id",
                header: "Action",
                sortable: false,
                render: (e) =>
                  e.status === "ALLOCATED" ? (
                    <span className="text-xs text-slate-400 dark:text-slate-400">{t("mpesa_page.reconciled")}</span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelected(e);
                        setLearnerID("");
                      }}
                    >
                      {t("mpesa_page.reconcile")}
                    </Button>
                  ),
              },
            ]}
          />
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400">{t("mpesa_page.footer_note")}</p>
      </div>

      <Dialog
        open={Boolean(selected)}
        onClose={() => {
          setSelected(null);
          setLearnerID("");
        }}
        title={t("mpesa_page.dialog_title")}
      >
        {selected && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 text-sm space-y-1">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">{t("mpesa_page.trans_id")}</span>
                <span className="font-mono font-medium">{selected.trans_id}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">{t("mpesa_page.amount")}</span>
                <span className="font-semibold tabular-nums">KES {formatMoney(selected.amount)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-400">{t("mpesa_page.reference")}</span>
                <span>{selected.bill_ref || "—"}</span>
              </div>
            </div>

            <FormField label={t("mpesa_page.apply_to_learner")} required helper={t("mpesa_page.dialog_help")}>
              <select
                className="input-field"
                value={learnerID}
                onChange={(e) => setLearnerID(e.target.value)}
              >
                <option value="">{t("mpesa_page.select_learner")}</option>
                {learners.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setSelected(null);
                  setLearnerID("");
                }}
                disabled={resolving}
              >
                {t("mpesa_page.cancel")}
              </Button>
              <Button
                variant="primary"
                onClick={resolve}
                loading={resolving}
                disabled={!learnerID}
              >
                {t("mpesa_page.verify_reconcile")}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </ErrorBoundary>
  );
}

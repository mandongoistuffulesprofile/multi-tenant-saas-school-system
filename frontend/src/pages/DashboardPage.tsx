import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  CreditCard,
  FileText,
  Plus,
  Receipt,
  RefreshCw,
  Send,
  Smartphone,
  TriangleAlert,
  Users,
  Wallet,
} from "lucide-react";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { ACADEMIC_ROLES, FINANCE_ROLES, SCHOOL_ADMIN_ROLES } from "../lib/roles";
import ViewState, { StaleBanner } from "../components/organisms/ViewState";
import GettingStartedChecklist from "../components/organisms/GettingStartedChecklist";
import { MorningBriefing } from "../components/organisms/MorningBriefing";
import Dialog from "../components/dialog/Dialog";
import Card, { KPIStatCard, KPIStrip } from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import Button from "../components/atoms/Button";
import HelpTip from "../components/atoms/HelpTip";
import { useToast } from "../components/toast/ToastProvider";
import { formatKES } from "../utils/currency";
import { sumMoney, type Money } from "../lib/money";

interface FinanceSummary {
  collected: number;
  outstanding: number;
  invoice_count: number;
  unmatched_count: number;
  collection_rate: number;
  by_grade: { grade_label: string; total_amount: number; amount_paid: number; amount_outstanding: number }[];
}

interface ArrearsLearner {
  learner_id: string;
  admission_number: string;
  learner_name: string;
  grade_label: string;
  stream_name: string;
  outstanding: number;
  invoice_count: number;
  oldest_due_date: string;
  bucket: string;
}

interface MpesaEvent {
  event_id: string;
  trans_id: string;
  trans_time: string;
  amount: number;
  bill_ref?: string;
  status: "ALLOCATED" | "SUSPENSE" | "FAILED";
}

interface ReportRun {
  run_id: string;
  status: string;
  learner_count: number;
  generated_count: number;
  created_at: string;
  term_id?: string;
}

interface ReportCard {
  card_id: string;
  status: string;
}

interface Template {
  template_id: string;
  name?: string;
  is_default?: boolean;
}

const EMPTY_FINANCE: FinanceSummary = {
  collected: 0,
  outstanding: 0,
  invoice_count: 0,
  unmatched_count: 0,
  collection_rate: 0,
  by_grade: [],
};

const BUCKETS = [
  { key: "0_30", label: "Under KES 5,000" },
  { key: "30_60", label: "KES 5,000 – 19,999" },
  { key: "60_90", label: "KES 20,000 – 49,999" },
  { key: "90_PLUS", label: "KES 50,000+" },
];

const REMINDER_COPY =
  "Dear parent/guardian, our records show an outstanding school fee balance. Please settle it at your earliest convenience or contact the bursar's office to arrange a plan. Thank you.";

function safe<T>(
  promise: Promise<{ data: T }>,
  fallback: T,
): Promise<{ data: T; ok: boolean; status?: number }> {
  return promise
    .then((res) => ({ data: res.data ?? fallback, ok: true }))
    .catch((err: { response?: { status?: number } }) => ({
      data: fallback,
      ok: false,
      status: err?.response?.status,
    }));
}

function dateLabel(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

function statusVariant(status: string): "success" | "warning" | "danger" {
  const normalized = status.toUpperCase();
  if (normalized === "ALLOCATED" || normalized === "PUBLISHED" || normalized === "COMPLETED") {
    return "success";
  }
  if (normalized === "FAILED" || normalized === "ERROR") {
    return "danger";
  }
  return "warning";
}

function statusLabel(status: string): string {
  const normalized = status.toUpperCase();
  if (normalized === "SUSPENSE") return "Needs review";
  if (normalized === "ALLOCATED") return "Allocated";
  if (normalized === "FAILED") return "Failed";
  return normalized.charAt(0) + normalized.slice(1).toLowerCase();
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const { roles, tenantId } = useAuthStore();
  const { toast } = useToast();

  const isSaasAdmin = roles.includes("SAAS_ADMIN") || roles.includes("SUPER_ADMIN");
  const isParent = roles.includes("PARENT") || roles.includes("GUARDIAN");
  const canFinance = roles.some((r) => FINANCE_ROLES.includes(r as any));
  const canAcademic = roles.some((r) => ACADEMIC_ROLES.includes(r as any));
  const canGenerateReports = roles.some((r) => SCHOOL_ADMIN_ROLES.includes(r as any));

  const [loading, setLoading] = useState(true);
  const [degraded, setDegraded] = useState(false);
  const [financeDegraded, setFinanceDegraded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [finance, setFinance] = useState<FinanceSummary>(EMPTY_FINANCE);
  const [arrears, setArrears] = useState<ArrearsLearner[]>([]);
  const [events, setEvents] = useState<MpesaEvent[]>([]);
  const [mpesaStats, setMpesaStats] = useState({ total: 0, allocated: 0, suspense: 0, sync_percent: 0 });
  const [runs, setRuns] = useState<ReportRun[]>([]);
  const [cards, setCards] = useState<ReportCard[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [counts, setCounts] = useState({ learners: 0, staff: 0, registers: 0, assessments: 0 });

  const [reminderOpen, setReminderOpen] = useState(false);
  const [selectedLearners, setSelectedLearners] = useState<string[]>([]);
  const [reminderBody, setReminderBody] = useState(REMINDER_COPY);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);

    const learnerTotal = api
      .get("/learners", { params: { limit: 1 } })
      .then((res) => ({
        data: Number(res.headers?.["x-total-count"] ?? (Array.isArray(res.data) ? res.data.length : 0)),
        ok: true,
      }))
      .catch((err: { response?: { status?: number } }) => ({
        data: 0,
        ok: false,
        status: err?.response?.status,
      }));

    const tasks: Promise<{ data: any; ok: boolean; status?: number }>[] = [
      learnerTotal,
      safe(api.get("/staff"), []),
      safe(api.get("/attendance/registers"), []),
      safe(api.get("/assessment/events"), []),
    ];
    if (canFinance) {
      tasks.push(
        safe<FinanceSummary>(api.get("/finance/dashboard"), EMPTY_FINANCE),
        safe(api.get("/finance/arrears"), { learners: [] }),
        safe(api.get("/finance/mpesa/events"), { events: [], stats: {} }),
      );
    }
    if (canAcademic) {
      tasks.push(
        safe(api.get("/reports/runs"), []),
        safe(api.get("/reports/cards"), []),
        safe(api.get("/reports/templates"), []),
      );
    }

    const results = await Promise.all(tasks);
    const byIndex = (i: number) => results[i]?.data;

    const learnerCount = Number(byIndex(0) || 0);
    const staff = Array.isArray(byIndex(1)) ? byIndex(1) : [];
    const registers = Array.isArray(byIndex(2)) ? byIndex(2) : [];
    const assessments = Array.isArray(byIndex(3)) ? byIndex(3) : [];

    setCounts({
      learners: learnerCount,
      staff: staff.length,
      registers: registers.length,
      assessments: assessments.filter((e: any) => String(e.status || "").toUpperCase() === "OPEN").length,
    });

    let offset = 4;
    if (canFinance) {
      setFinance(byIndex(offset) ?? EMPTY_FINANCE);
      const arr = byIndex(offset + 1);
      setArrears(Array.isArray(arr?.learners) ? arr.learners : []);
      const ev = byIndex(offset + 2);
      setEvents(Array.isArray(ev?.events) ? ev.events : []);
      setMpesaStats({
        total: Number(ev?.stats?.total || 0),
        allocated: Number(ev?.stats?.allocated || 0),
        suspense: Number(ev?.stats?.suspense || 0),
        sync_percent: Number(ev?.stats?.sync_percent || 0),
      });
      offset += 3;
    }
    if (canAcademic) {
      setRuns(Array.isArray(byIndex(offset)) ? byIndex(offset) : []);
      setCards(Array.isArray(byIndex(offset + 1)) ? byIndex(offset + 1) : []);
      setTemplates(Array.isArray(byIndex(offset + 2)) ? byIndex(offset + 2) : []);
    }

    const failed = results.filter((r) => !r.ok);
    // Finance panels are indices 4..6 when the role can see them. A briefing
    // built on half of those figures must not render.
    const financeResults = canFinance ? results.slice(4, 7) : [];
    setFinanceDegraded(financeResults.some((r) => !r.ok));
    const refused =
      results.length > 0 &&
      results.every((r) => !r.ok) &&
      failed.some((r) => r.status === 401 || r.status === 403);
    setForbidden(refused);
    setLoadFailed(results.length > 0 && results.every((r) => !r.ok) && !refused);
    setDegraded(failed.length > 0 && failed.length < results.length);
    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => {
    if (isSaasAdmin || isParent) {
      setLoading(false);
      return;
    }
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSaasAdmin, isParent, canFinance, canAcademic]);

  const bandTotals = useMemo(() => {
    return BUCKETS.map((bucket) => {
      const rows = arrears.filter((a) => a.bucket === bucket.key);
      return {
        ...bucket,
        count: rows.length,
        amount: sumMoney(rows.map((row) => row.outstanding)) as Money,
      };
    });
  }, [arrears]);

  // Arrears age and the value stranded in reconciliation, derived from data
  // already loaded. No extra request, no estimated figure.
  const briefing = useMemo(() => {
    const now = Date.now();
    const day = 86_400_000;
    let overdueCount = 0;
    let oldestOverdueDays = 0;
    for (const row of arrears) {
      if (!row.oldest_due_date) continue;
      const due = new Date(row.oldest_due_date).getTime();
      if (!Number.isFinite(due)) continue;
      const days = Math.floor((now - due) / day);
      if (days > 30) {
        overdueCount += 1;
        oldestOverdueDays = Math.max(oldestOverdueDays, days);
      }
    }
    const unmatchedValue = events
      .filter((event) => event.status === "SUSPENSE")
      .reduce((sum, event) => sum + Number(event.amount || 0), 0);
    return { overdueCount, oldestOverdueDays, unmatchedValue };
  }, [arrears, events]);

  const publishedCards = cards.filter((c) => String(c.status).toUpperCase() === "PUBLISHED").length;
  const latestRun = runs[0];
  const reportPercent = cards.length > 0 ? Math.round((publishedCards * 100) / cards.length) : 0;

  const openReminderDialog = () => {
    setSelectedLearners(arrears.slice(0, 10).map((a) => a.learner_id));
    setReminderBody(REMINDER_COPY);
    setReminderOpen(true);
  };

  const sendReminders = async () => {
    if (selectedLearners.length === 0) {
      toast("Select at least one learner", { type: "error" });
      return;
    }
    setSendingReminders(true);
    try {
      const res = await api.post("/finance/arrears/reminders", {
        learner_ids: selectedLearners,
        body_text: reminderBody.trim() || undefined,
      });
      const queued = Number(res.data?.queued || 0);
      toast(`Queued ${queued} reminder${queued === 1 ? "" : "s"} to primary guardians`, {
        type: queued > 0 ? "success" : "warning",
      });
      setReminderOpen(false);
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not queue reminders", { type: "error" });
    } finally {
      setSendingReminders(false);
    }
  };

  const defaultTemplate = templates.find((tpl) => tpl.is_default) || templates[0];

  const openReportDialog = () => {
    if (!defaultTemplate) {
      toast("No report template is configured. Set one up before generating cards.", { type: "error" });
      return;
    }
    setReportOpen(true);
  };

  const generateReports = async () => {
    if (!defaultTemplate) return;
    setGenerating(true);
    try {
      await api.post("/reports/runs", {
        term_id: "current",
        template_id: defaultTemplate.template_id,
      });
      toast("Report card generation started", { type: "success" });
      setReportOpen(false);
      await load();
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not start report card generation", { type: "error" });
    } finally {
      setGenerating(false);
    }
  };

  if (loading) return <ViewState state="loading" />;
  if (forbidden) return <ViewState state="forbidden" onDismiss={() => history.back()} />;
  if (loadFailed) return <ViewState state="error" onRetry={() => void load(true)} />;

  // ---------- Parent variant ----------
  if (isParent) {
    return (
      <div className="mx-auto max-w-[1400px] space-y-6">
        <div>
          <h1 className="text-display">{t("dashboard")}</h1>
          <p className="mt-1 text-caption">Follow your children’s fees, attendance and progress.</p>
        </div>
        <div className="card grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Link to="/parent" className="flex flex-col items-center p-6 text-center transition-colors hover:bg-slate-50 dark:bg-slate-900/70">
            <Users className="mb-2 h-6 w-6 stroke-[1.5] text-slate-500 dark:text-slate-400" />
            <div className="text-heading">My Children</div>
          </Link>
          <Link to="/parent/fees" className="flex flex-col items-center p-6 text-center transition-colors hover:bg-slate-50 dark:bg-slate-900/70">
            <CreditCard className="mb-2 h-6 w-6 stroke-[1.5] text-slate-500 dark:text-slate-400" />
            <div className="text-heading">Fees</div>
          </Link>
          <Link to="/parent/notices" className="flex flex-col items-center p-6 text-center transition-colors hover:bg-slate-50 dark:bg-slate-900/70">
            <Receipt className="mb-2 h-6 w-6 stroke-[1.5] text-slate-500 dark:text-slate-400" />
            <div className="text-heading">Notices</div>
          </Link>
        </div>
      </div>
    );
  }

  // ---------- Platform variant ----------
  if (isSaasAdmin) {
    return (
      <div className="mx-auto max-w-[1400px] space-y-6">
        <div>
          <h1 className="text-display">Platform overview</h1>
          <p className="mt-1 text-caption">Tenant operations, subscriptions and service health.</p>
        </div>
        <div className="card grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Link to="/platform/operations" className="block p-5 transition-colors hover:bg-slate-50 dark:bg-slate-900/70">
            <BarChart3 className="mb-2.5 h-5 w-5 text-slate-400 dark:text-slate-400 stroke-[1.75]" />
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Operations Centre</div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Live tenant health and onboarding state.</p>
          </Link>
          <Link to="/platform/tenants" className="block p-5 transition-colors hover:bg-slate-50 dark:bg-slate-900/70">
            <Users className="mb-2.5 h-5 w-5 text-slate-400 dark:text-slate-400 stroke-[1.75]" />
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Tenant Registry</div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Schools, plans and provisioning.</p>
          </Link>
          <Link to="/platform/subscriptions" className="block p-5 transition-colors hover:bg-slate-50 dark:bg-slate-900/70">
            <FileText className="mb-2.5 h-5 w-5 text-slate-400 dark:text-slate-400 stroke-[1.75]" />
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Subscriptions</div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Billing and plan assignments.</p>
          </Link>
        </div>
      </div>
    );
  }

  // ---------- School leadership overview ----------
  const schoolCode = (() => {
    try {
      return localStorage.getItem("school_code") || tenantId || "—";
    } catch {
      return tenantId || "—";
    }
  })();

  const todayFormatted = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const suspenseCount = events.filter((e) => e.status === "SUSPENSE").length;

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {todayFormatted} · <span className="font-mono">{schoolCode}</span>
          </p>
          <h1 className="mt-1 text-display">Overview</h1>
          <p className="mt-1 text-caption">Fees, M-Pesa receipts, and academic reporting.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void load()} disabled={refreshing}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
          <Link to="/learners?action=new" className="btn-secondary">
            <Plus className="h-3.5 w-3.5" /> Add learner
          </Link>
          {canFinance && (
            <Link to="/finance/payments?action=record" className="btn-primary">
              <CreditCard className="h-3.5 w-3.5" /> Record payment
            </Link>
          )}
        </div>
      </div>

      {degraded && (
        <StaleBanner
          message="Some panels could not refresh. Figures shown may be incomplete; retry before relying on them for a board report."
          onRetry={() => void load()}
        />
      )}

      {/* The briefing reads the figures below back in plain language. It is
          skipped entirely when a finance panel failed to load, so it can never
          state a position built on half the numbers. */}
      {canFinance && (
        <MorningBriefing
          collected={finance.collected}
          outstanding={finance.outstanding}
          collectionRate={finance.collection_rate}
          invoiceCount={finance.invoice_count}
          unmatchedCount={finance.unmatched_count || 0}
          unmatchedValue={briefing.unmatchedValue}
          learnerCount={arrears.length}
          overdueCount={briefing.overdueCount}
          oldestOverdueDays={briefing.oldestOverdueDays}
          loadingErrors={financeDegraded}
        />
      )}

      {(canFinance || canAcademic) && (
        <GettingStartedChecklist
          storageKey={`onboarding:${tenantId || schoolCode}:v1`}
          autoCompletedIds={[
            ...(counts.learners > 0 ? ["learners"] : []),
            ...(finance.invoice_count > 0 ? ["fees"] : []),
            ...(counts.staff > 1 ? ["staff"] : []),
            ...(events.length > 0 ? ["mpesa"] : []),
            ...(counts.registers > 0 ? ["attendance"] : []),
          ]}
        />
      )}

      <KPIStrip columns={4}>
        {canFinance ? (
          <>
            <KPIStatCard
              bare
              title="Fees collected"
              value={formatKES(finance.collected)}
              hint="Total amount paid against invoices in this school. The collection rate compares collected against collected plus outstanding."
              icon={Wallet}
              footnote={`${Math.round(finance.collection_rate)}% collection rate`}
              to="/finance/payments"
            />
            <KPIStatCard
              bare
              title="Outstanding fees"
              value={formatKES(finance.outstanding)}
              hint="Total unpaid balance across all issued invoices."
              icon={TriangleAlert}
              tone={finance.outstanding > 0 ? "warning" : "default"}
              footnote={`${arrears.length} learner${arrears.length === 1 ? "" : "s"} in arrears`}
              to="/finance/invoices"
            />
            <KPIStatCard
              bare
              title="Unmatched receipts"
              value={String(finance.unmatched_count || 0)}
              hint="M-Pesa receipts not yet matched to a learner invoice. Review and match them from Reconciliation."
              icon={Smartphone}
              tone={finance.unmatched_count > 0 ? "warning" : "default"}
              footnote={`${suspenseCount} awaiting review`}
              to="/finance/reconciliation"
            />
            <KPIStatCard
              bare
              title="Report cards published"
              value={`${publishedCards}/${cards.length}`}
              hint="Published report cards are visible to linked guardians. Draft cards remain internal until a run is published."
              icon={ClipboardList}
              footnote={cards.length ? `${reportPercent}% published` : "No cards generated yet"}
              to="/reports"
            />
          </>
        ) : (
          <>
            <KPIStatCard
              bare
              title="Learners"
              value={counts.learners.toLocaleString()}
              hint="Active learners visible to this school account."
              icon={Users}
              footnote="Enrolled records"
              to="/learners"
            />
            <KPIStatCard
              bare
              title="Staff"
              value={counts.staff.toLocaleString()}
              hint="Staff profiles recorded for this school."
              icon={Users}
              footnote="Staff on record"
              to="/staff"
            />
            <KPIStatCard
              bare
              title="Open assessments"
              value={counts.assessments.toLocaleString()}
              hint="Assessment events currently open for evidence capture."
              icon={ClipboardList}
              footnote="Accepting results"
              to="/assessment"
            />
            <KPIStatCard
              bare
              title="Report cards published"
              value={`${publishedCards}/${cards.length}`}
              hint="Published report cards are visible to linked guardians."
              icon={FileText}
              footnote={cards.length ? `${reportPercent}% published` : "No cards generated yet"}
              to="/reports"
            />
          </>
        )}
      </KPIStrip>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {canFinance && (
          <>
            <Card padded={false} className="xl:col-span-2 flex flex-col">
              <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                <div>
                  <h2 className="flex items-center gap-1.5 text-heading">
                    Fee balances
                    <HelpTip text="Outstanding balances grouped by amount band. The oldest due date is shown per learner." />
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Balances by band and learners with the largest overdue amounts.
                  </p>
                </div>
                <Link to="/finance/reconciliation" className="text-xs font-medium text-brand-800 hover:underline whitespace-nowrap">
                  Open reconciliation
                </Link>
              </div>

              <div className="grid grid-cols-2 border-y border-slate-200 dark:border-slate-700 dark:border-slate-600 divide-x divide-y divide-slate-200 bg-slate-50 dark:bg-slate-900/50 lg:grid-cols-4 lg:divide-y-0">
                {bandTotals.map((band) => (
                  <div key={band.key} className="px-4 py-3">
                    <div className="text-xs text-slate-500 dark:text-slate-400">{band.label}</div>
                    <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">{formatKES(band.amount)}</div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {band.count} learner{band.count === 1 ? "" : "s"}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex-1">
                {arrears.length === 0 ? (
                  <div className="px-5 py-10 text-center">
                    <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-600 stroke-[1.5]" />
                    <p className="mt-2 text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">No outstanding balances</p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Every issued invoice is settled or no invoices exist yet.</p>
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 sm:hidden">
                      {arrears.slice(0, 6).map((row) => (
                        <div key={`card-${row.learner_id}`} className="px-5 py-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{row.learner_name || "Unnamed learner"}</div>
                              <div className="font-mono text-xs text-slate-500 dark:text-slate-400">{row.admission_number || row.learner_id}</div>
                              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                {[row.grade_label, row.stream_name].filter(Boolean).join(" · ") || "No class"}
                                {row.oldest_due_date ? ` · due ${dateLabel(row.oldest_due_date)}` : ""}
                              </div>
                            </div>
                            <div className="shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                              {formatKES(row.outstanding)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="w-full min-w-[540px] text-left text-sm">
                        <thead className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/70 text-xs font-medium text-slate-500 dark:text-slate-400">
                          <tr>
                            <th className="px-5 py-2.5 font-medium">Learner</th>
                            <th className="px-5 py-2.5 font-medium">Grade</th>
                            <th className="px-5 py-2.5 font-medium text-right">Outstanding</th>
                            <th className="px-5 py-2.5 font-medium">Oldest due</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {arrears.slice(0, 6).map((row) => (
                            <tr key={row.learner_id} className="hover:bg-slate-50 dark:bg-slate-900/70 transition-colors">
                              <td className="px-5 py-3">
                                <div className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{row.learner_name || "Unnamed learner"}</div>
                                <div className="font-mono text-xs text-slate-500 dark:text-slate-400">{row.admission_number || row.learner_id}</div>
                              </td>
                              <td className="px-5 py-3 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                                {[row.grade_label, row.stream_name].filter(Boolean).join(" · ") || "—"}
                              </td>
                              <td className="px-5 py-3 text-right font-medium tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                                {formatKES(row.outstanding)}
                              </td>
                              <td className="px-5 py-3 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">{dateLabel(row.oldest_due_date)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 px-5 py-3.5 bg-slate-50 dark:bg-slate-900/40">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Reminders are queued as SMS to primary guardians.
                </p>
                <Button size="sm" onClick={openReminderDialog} disabled={arrears.length === 0}>
                  <Send className="h-3.5 w-3.5" /> Send reminders
                </Button>
              </div>
            </Card>

            <Card padded={false} className="flex flex-col">
              <div className="flex items-start justify-between gap-3 px-5 py-4">
                <div>
                  <h2 className="flex items-center gap-1.5 text-heading">
                    M-Pesa receipts
                    <HelpTip text="Paybill receipts arrive in the inbox first. Allocated receipts match a payment; suspense receipts need manual review." />
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Latest paybill activity.</p>
                </div>
                <Link to="/finance/mpesa" className="text-xs font-medium text-brand-800 hover:underline whitespace-nowrap">
                  Ledger
                </Link>
              </div>

              <div className="grid grid-cols-3 border-y border-slate-200 dark:border-slate-700 dark:border-slate-600 divide-x divide-slate-200 bg-slate-50 dark:bg-slate-900/50">
                <div className="px-4 py-2.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{mpesaStats.total}</div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Allocated</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{mpesaStats.allocated}</div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Synced</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{mpesaStats.sync_percent}%</div>
                </div>
              </div>

              <div className="flex-1 divide-y divide-slate-100">
                {events.length === 0 ? (
                  <div className="px-5 py-10 text-center">
                    <Smartphone className="mx-auto h-6 w-6 text-slate-400 dark:text-slate-400 stroke-[1.5]" />
                    <p className="mt-2 text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">No receipts yet</p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Receipts appear once the paybill callback is connected and payments arrive.
                    </p>
                  </div>
                ) : (
                  events.slice(0, 4).map((event) => (
                    <div key={event.event_id} className="flex items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{event.trans_id}</div>
                        <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {event.bill_ref || "No reference"} · {dateLabel(event.trans_time)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{formatKES(event.amount)}</div>
                        <div className="mt-0.5">
                          <Badge variant={statusVariant(event.status)}>{statusLabel(event.status)}</Badge>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <Link
                to="/finance/reconciliation"
                className="flex items-center justify-between border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/40 px-5 py-3 text-xs font-medium text-brand-800 transition-colors hover:bg-slate-50 dark:bg-slate-900"
              >
                <span>Match M-Pesa receipts</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </Card>
          </>
        )}

        <Card padded={false} className="xl:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
            <div>
              <h2 className="flex items-center gap-1.5 text-heading">
                Reports &amp; readiness
                <HelpTip text="A report run generates cards from captured assessment results for the current term. Publishing releases cards to linked guardians." />
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Current term assessment and report card progress.</p>
            </div>
            {canGenerateReports && (
              <Button size="sm" variant="secondary" onClick={openReportDialog}>
                <FileText className="h-3.5 w-3.5" /> Generate report cards
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 border-y border-slate-200 dark:border-slate-700 dark:border-slate-600 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Open assessments</div>
              <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">{counts.assessments}</div>
              <Link to="/assessment" className="mt-2 inline-block text-xs font-medium text-brand-800 hover:underline">
                Review assessments
              </Link>
            </div>
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Attendance registers</div>
              <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">{counts.registers}</div>
              <Link to="/attendance" className="mt-2 inline-block text-xs font-medium text-brand-800 hover:underline">
                Open attendance
              </Link>
            </div>
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Latest report run</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
                  {latestRun ? statusLabel(latestRun.status) : "None yet"}
                </span>
                {latestRun && (
                  <Badge variant={statusVariant(latestRun.status)} className="tabular-nums">
                    {latestRun.generated_count}/{latestRun.learner_count}
                  </Badge>
                )}
              </div>
              <Link to="/reports" className="mt-2 inline-block text-xs font-medium text-brand-800 hover:underline">
                Open reports
              </Link>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Published report cards</span>
              <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                {publishedCards} of {cards.length} ({reportPercent}%)
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-brand-800 transition-all duration-300"
                style={{ width: `${reportPercent}%` }}
              />
            </div>
            {cards.length === 0 && (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Generate a run once assessment marks are captured to print and publish cards.
              </p>
            )}
          </div>
        </Card>

        <Card padded={false} className="flex flex-col">
          <div className="px-5 py-4">
            <h2 className="text-heading">School summary</h2>
          </div>
          <dl className="divide-y divide-slate-100 border-y border-slate-200 dark:border-slate-700 dark:border-slate-600 text-sm">
            <div className="flex items-center justify-between px-5 py-2.5">
              <dt className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Learners</dt>
              <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{counts.learners.toLocaleString()}</dd>
            </div>
            <div className="flex items-center justify-between px-5 py-2.5">
              <dt className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Staff</dt>
              <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{counts.staff.toLocaleString()}</dd>
            </div>
            <div className="flex items-center justify-between px-5 py-2.5">
              <dt className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Invoices issued</dt>
              <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{finance.invoice_count.toLocaleString()}</dd>
            </div>
            <div className="flex items-center justify-between px-5 py-2.5">
              <dt className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Registers</dt>
              <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{counts.registers.toLocaleString()}</dd>
            </div>
          </dl>

          <div className="divide-y divide-slate-100">
            <Link
              to="/attendance"
              className="flex items-center justify-between px-5 py-3 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:bg-slate-50 dark:bg-slate-900"
            >
              <span className="inline-flex items-center gap-2.5">
                <CalendarCheck className="h-4 w-4 text-slate-400 dark:text-slate-400" /> Daily roll call
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-400" />
            </Link>
            <Link
              to="/finance/payments?action=record"
              className="flex items-center justify-between px-5 py-3 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:bg-slate-50 dark:bg-slate-900"
            >
              <span className="inline-flex items-center gap-2.5">
                <CreditCard className="h-4 w-4 text-slate-400 dark:text-slate-400" /> Record fee payment
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-400" />
            </Link>
            {canAcademic && (
              <Link
                to="/assessment"
                className="flex items-center justify-between px-5 py-3 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:bg-slate-50 dark:bg-slate-900"
              >
                <span className="inline-flex items-center gap-2.5">
                  <ClipboardList className="h-4 w-4 text-slate-400 dark:text-slate-400" /> CBC rubric entry
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-400" />
              </Link>
            )}
          </div>
        </Card>
      </div>

      <Dialog open={reminderOpen} onClose={() => setReminderOpen(false)} title="Send fee reminders" className="max-w-xl">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Queues one SMS per selected learner to the primary guardian with a phone number on record. Learners without
            a primary payer are skipped by the server.
          </p>
          <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600">
            {arrears.slice(0, 12).map((row) => (
              <label key={row.learner_id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm hover:bg-slate-50 dark:bg-slate-900 cursor-pointer">
                <span className="flex min-w-0 items-center gap-2.5">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800"
                    checked={selectedLearners.includes(row.learner_id)}
                    onChange={(e) =>
                      setSelectedLearners((prev) =>
                        e.target.checked ? [...prev, row.learner_id] : prev.filter((id) => id !== row.learner_id)
                      )
                    }
                  />
                  <span className="truncate text-slate-800 dark:text-slate-100 dark:text-slate-50">{row.learner_name || row.admission_number}</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{formatKES(row.outstanding)}</span>
              </label>
            ))}
          </div>
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Message</span>
            <textarea
              rows={4}
              className="input-field resize-none"
              value={reminderBody}
              onChange={(e) => setReminderBody(e.target.value)}
              maxLength={480}
            />
            <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Sent as-is; avoid learner names and fee amounts in SMS.</span>
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-4">
            <Button variant="secondary" onClick={() => setReminderOpen(false)} disabled={sendingReminders}>
              Cancel
            </Button>
            <Button
              loading={sendingReminders}
              onClick={() => void sendReminders()}
              disabled={sendingReminders || selectedLearners.length === 0}
            >
              {sendingReminders ? "Queuing…" : `Queue ${selectedLearners.length} reminder${selectedLearners.length === 1 ? "" : "s"}`}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={reportOpen} onClose={() => setReportOpen(false)} title="Generate report cards" className="max-w-md">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Generates report cards for the current term using <strong>{defaultTemplate?.name || "the default template"}</strong>.
            Existing results are used; marks are not changed.
          </p>
          <div className="rounded-lg border border-warning/25 bg-warning-50 px-3.5 py-2.5 text-xs text-warning-700">
            Cards are created as drafts. Review them in Reports before publishing to guardians.
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-4">
            <Button variant="secondary" onClick={() => setReportOpen(false)} disabled={generating}>
              Cancel
            </Button>
            <Button loading={generating} onClick={() => void generateReports()} disabled={generating}>
              {generating ? "Starting…" : "Generate cards"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

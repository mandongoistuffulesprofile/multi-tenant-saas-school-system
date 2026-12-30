import React, { useEffect, useState } from "react";
import { Users, UserCog, CalendarCheck, IdCard, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { formatKES } from "../utils/kenyaFormatters";
import Card, { KPIStatCard, KPIStrip } from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import Button from "../components/atoms/Button";
import ViewState from "../components/organisms/ViewState";

type BOMData = {
  learners: number;
  teachers: number;
  invoices: number;
  invoiced: number;
  collected: number;
  outstanding: number;
  attendancePct: number | null;
  withoutUpi: number;
  chainDepth: number | null;
  chainOk: boolean | null;
  chainEnabled: boolean;
  termLabel: string | null;
};

/**
 * BOM Oversight (Board of Management / QASO statutory view).
 * Every figure is computed strictly from live school records with no fabricated numbers.
 */
export const BOMOversight: React.FC = () => {
  const { i18n } = useTranslation();
  const sw = i18n.language === "sw";
  const [data, setData] = useState<BOMData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const safe = (path: string) => api.get(path).then((r) => r.data).catch(() => null);
    Promise.all([
      safe("/learners"),
      safe("/staff"),
      safe("/finance/invoices"),
      safe("/finance/payments"),
      safe("/attendance/marks"),
      safe("/finance/ledger/verify"),
      safe("/academic/current"),
    ])
      .then(([l, s, inv, pay, att, chain, cal]) => {
        const learners = Array.isArray(l) ? l : [];
        const staff = Array.isArray(s) ? s : [];
        const invoices = Array.isArray(inv) ? inv : [];
        const payments = Array.isArray(pay) ? pay : [];
        const marks = Array.isArray(att) ? att : [];
        const teachers = staff.filter(
          (m: any) => String(m.role || m.roles?.[0] || "").toUpperCase().indexOf("TEACHER") > -1,
        );
        const present = marks.filter((m: any) => String(m.status).toUpperCase() === "PRESENT").length;
        const marked = marks.filter((m: any) =>
          ["PRESENT", "ABSENT"].includes(String(m.status).toUpperCase()),
        ).length;
        const withoutUpi = learners.filter((l2: any) => !l2.upi_nemis_number).length;
        const chainEnabled = Boolean(chain && typeof chain === "object" && "valid" in chain);
        const termPart = cal?.term?.name || cal?.term_label || null;
        const yearPart = cal?.academic_year?.name || cal?.year_label || null;
        const termLabel = termPart && yearPart ? `${termPart}, ${yearPart}` : termPart || yearPart || null;

        setData({
          learners: learners.length,
          teachers: teachers.length,
          invoices: invoices.length,
          invoiced: invoices.reduce((a: number, x: any) => a + Number(x.total_amount || 0), 0),
          collected: payments.reduce((a: number, x: any) => a + Number(x.amount || 0), 0),
          outstanding: invoices.reduce((a: number, x: any) => a + Number(x.amount_outstanding || 0), 0),
          attendancePct: marked ? Math.round((present / marked) * 1000) / 10 : null,
          withoutUpi,
          chainDepth: chainEnabled ? (chain as any).depth ?? null : null,
          chainOk: chainEnabled ? (chain as any).valid : null,
          chainEnabled,
          termLabel,
        });
      })
      .catch(() => {
        setData({
          learners: 0,
          teachers: 0,
          invoices: 0,
          invoiced: 0,
          collected: 0,
          outstanding: 0,
          attendancePct: null,
          withoutUpi: 0,
          chainDepth: null,
          chainOk: null,
          chainEnabled: false,
          termLabel: null,
        });
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading || !data) {
    return <ViewState state="loading" />;
  }

  const ratio =
    data.learners && data.teachers
      ? `Ratio 1 : ${Math.round(data.learners / Math.max(data.teachers, 1))}`
      : undefined;
  const collectionPct = data.invoiced
    ? Math.round((data.collected / data.invoiced) * 1000) / 10
    : 0;

  const L = {
    title: sw ? "Usimamizi wa Bodi (BOM)" : "Board Oversight",
    sub: sw
      ? "Muhtasari wa takwimu za shule na fedha kwa ajili ya Bodi ya Usimamizi."
      : "School enrolment, staffing, attendance, and fee collection summary for the Board of Management.",
    learners: sw ? "Wanafunzi walioandikishwa" : "Enrolled learners",
    learnersNote: sw ? "Orodha ya shule" : "Active school register",
    teachers: sw ? "Walimu" : "Teaching staff",
    attendance: sw ? "Mahudhurio" : "Attendance rate",
    attendanceNote: sw ? "Waliopo kati ya waliorekodiwa" : "Present of marked sessions",
    missingUpi: sw ? "Bila namba ya UPI" : "Missing NEMIS UPI",
    missingUpiNote: sw ? `kati ya wanafunzi ${data.learners}` : `of ${data.learners} learners`,
    financeHeading: sw ? "Muhtasari wa ukusanyaji wa ada" : "Fee collection summary",
    invoiced: sw ? "Ada iliyotozwa" : "Invoiced fees",
    collected: sw ? "Ada iliyokusanywa" : "Collected",
    outstanding: sw ? "Deni linalodaiwa" : "Outstanding balance",
    efficiency: sw ? "Kiwango cha ukusanyaji" : "Collection rate",
    capitation: sw ? "Ruzuku ya Serikali (Capitation)" : "Government capitation",
    capitationNote: sw
      ? "Ripoti za SIMBA na NEMIS za wizara hazifuatiliwi hapa bado na zinaendelea kutumwa nje ya mfumo."
      : "MoE SIMBA and NEMIS capitation returns remain external and are not tracked in this view.",
    forensicsNote: !data.chainEnabled
      ? sw
        ? "Uthibitishaji wa daftari lenye hash haujawashwa kwenye usakinishaji huu; takwimu zinatokana na rekodi za ada."
        : "Tamper-evident ledger verification is not enabled on this deployment. Figures reflect live finance records."
      : sw
        ? `Stakabadhi ${data.chainDepth ?? 0} za M-Pesa zimethibitishwa kwenye daftari lisilobadilika.`
        : `${data.chainDepth ?? 0} M-Pesa receipts are verified in the append-only ledger.`,
    print: sw ? "Chapisha muhtasari" : "Print summary",
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-display">{L.title}</h1>
            {data.termLabel && <Badge variant="default">{data.termLabel}</Badge>}
          </div>
          <p className="text-caption mt-1">{L.sub}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => window.print()}
          className="print:hidden"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          {L.print}
        </Button>
      </div>

      <KPIStrip columns={4}>
        <KPIStatCard
          bare
          title={L.learners}
          value={data.learners.toLocaleString()}
          footnote={L.learnersNote}
          icon={Users}
        />
        <KPIStatCard
          bare
          title={L.teachers}
          value={data.teachers.toLocaleString()}
          footnote={ratio}
          icon={UserCog}
        />
        <KPIStatCard
          bare
          title={L.attendance}
          value={data.attendancePct != null ? `${data.attendancePct}%` : "—"}
          footnote={L.attendanceNote}
          icon={CalendarCheck}
        />
        <KPIStatCard
          bare
          title={L.missingUpi}
          value={`${data.withoutUpi} / ${data.learners}`}
          tone={data.withoutUpi > 0 ? "warning" : "default"}
          footnote={L.missingUpiNote}
          icon={IdCard}
        />
      </KPIStrip>

      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <h2 className="text-heading">{L.financeHeading}</h2>
          {data.chainEnabled && (
            <Badge variant={data.chainOk ? "success" : "warning"}>
              {data.chainOk ? (sw ? "Daftari salama" : "Ledger verified") : (sw ? "Inahitaji ukaguzi" : "Check ledger")}
            </Badge>
          )}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 divide-x divide-slate-200">
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{L.invoiced}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {formatKES(data.invoiced)}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{L.collected}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-success">
              {formatKES(data.collected)}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{L.outstanding}</p>
            <p className={`mt-1 text-lg font-semibold tabular-nums ${data.outstanding > 0 ? "text-danger" : "text-slate-900 dark:text-slate-100 dark:text-slate-50"}`}>
              {formatKES(data.outstanding)}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{L.efficiency}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {collectionPct}%
            </p>
          </div>
        </div>
        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{L.forensicsNote}</p>
          <div className="hidden sm:block w-36 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden shrink-0">
            <div
              className="h-full rounded-full bg-brand-800 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, collectionPct))}%` }}
            />
          </div>
        </div>
      </Card>

      <Card padded={false}>
        <div className="px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{L.capitation}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{L.capitationNote}</p>
        </div>
      </Card>
    </div>
  );
};

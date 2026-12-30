import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarCheck, CreditCard, Megaphone, Receipt, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ViewState from "../../components/organisms/ViewState";
import { LinkedLearner } from "../../lib/types";
import { formatKES } from "../../utils/currency";
import { addMoney, isPositiveMoney, parseMoney, type Money } from "../../lib/money";

interface ParentInvoice {
  invoice_id: string;
  learner_id?: string;
  amount_outstanding?: number;
}

function initialsOf(first?: string, last?: string) {
  const a = (first || "").trim().charAt(0).toUpperCase();
  const b = (last || "").trim().charAt(0).toUpperCase();
  return `${a}${b}` || "L";
}

export default function ParentHomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [learners, setLearners] = useState<LinkedLearner[]>([]);
  const [balances, setBalances] = useState<Record<string, Money>>({});
  const [familyBalance, setFamilyBalance] = useState<Money>(parseMoney(0));

  const load = () => {
    setState("loading");
    Promise.all([
      api.get<LinkedLearner[]>("/me/linked-learners"),
      api.get<ParentInvoice[]>("/finance/parent/invoices").catch(() => ({ data: [] as ParentInvoice[] })),
    ])
      .then(([learnersRes, invoicesRes]) => {
        const linked = Array.isArray(learnersRes.data) ? learnersRes.data : [];
        const invs = Array.isArray(invoicesRes.data) ? invoicesRes.data : [];
        const byLearner: Record<string, Money> = {};
        let total: Money = parseMoney(0);
        for (const inv of invs) {
          const outstanding = parseMoney(inv.amount_outstanding ?? 0);
          total = addMoney(total, outstanding);
          if (inv.learner_id) {
            byLearner[inv.learner_id] = addMoney(byLearner[inv.learner_id] ?? parseMoney(0), outstanding);
          }
        }
        setLearners(linked);
        setBalances(byLearner);
        setFamilyBalance(total);
        setState("content");
      })
      .catch(() => setState("error"));
  };

  useEffect(() => {
    load();
  }, []);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Could not load your linked learners. Check your connection and try again."
        onRetry={load}
      />
    );
  }
  if (learners.length === 0) {
    return (
      <ViewState
        state="empty"
        message={t("parent.no_children", { defaultValue: "No linked children" })}
      />
    );
  }

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-display">{t("parent.home", { defaultValue: "Family Home" })}</h1>
          <p className="text-body mt-1">
            {t("parent.children_summary", { defaultValue: "Your children's fees, attendance, and school updates." })}
          </p>
        </div>
        {isPositiveMoney(familyBalance) && (
          <Button variant="primary" size="md" onClick={() => navigate("/parent/fees")}>
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            Pay {formatKES(familyBalance)} via M-Pesa
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {learners.map((child) => {
          const balance = balances[child.learner_id] ?? parseMoney(0);
          return (
            <Card key={child.learner_id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div className="w-11 h-11 rounded-xl bg-brand-800/10 text-brand-800 flex items-center justify-center text-sm font-bold">
                    {initialsOf(child.first_name, child.last_name)}
                  </div>
                  <Badge variant="default">{child.grade_label ?? "—"}</Badge>
                </div>
                <h2 className="text-heading">
                  {child.first_name} {child.last_name}
                </h2>
                <p className="text-caption mt-0.5 font-mono">
                  {child.admission_number}
                  {child.stream_name ? ` · ${child.stream_name}` : ""}
                </p>
              </div>

              <div className="grid grid-cols-2 divide-x divide-slate-200 border-y border-slate-200 dark:border-slate-700 dark:border-slate-600 -mx-5">
                <div className="px-5 py-3">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t("balance", { defaultValue: "Balance" })}
                  </p>
                  <p className="mt-1 text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                    {formatKES(balance)}
                  </p>
                </div>
                <div className="px-5 py-3">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t("status", { defaultValue: "Fee status" })}
                  </p>
                  <p
                    className={`mt-1 text-base font-semibold ${
                      isPositiveMoney(balance) ? "text-warning-700" : "text-success"
                    }`}
                  >
                    {isPositiveMoney(balance) ? "Due" : "Settled"}
                  </p>
                </div>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  fullWidth
                  onClick={() => navigate("/parent/child")}
                >
                  {t("view", { defaultValue: "View Profile" })}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  fullWidth
                  onClick={() => navigate("/parent/fees")}
                >
                  {t("parent.pay_fees", { defaultValue: "Pay Fees" })}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      <section aria-label="Quick parent links" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => navigate("/parent/attendance")}
          className="card p-4 text-left hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
        >
          <CalendarCheck className="h-5 w-5 text-brand-800 mb-2" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
            {t("parent.attendance", { defaultValue: "Attendance" })}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">Daily gate &amp; class logs</p>
        </button>

        <button
          type="button"
          onClick={() => navigate("/parent/receipts")}
          className="card p-4 text-left hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
        >
          <Receipt className="h-5 w-5 text-brand-800 mb-2" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
            {t("parent.receipts", { defaultValue: "Receipts" })}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">Official M-Pesa &amp; cash receipts</p>
        </button>

        <button
          type="button"
          onClick={() => navigate("/parent/notices")}
          className="card p-4 text-left hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
        >
          <Megaphone className="h-5 w-5 text-brand-800 mb-2" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
            {t("notices", { defaultValue: "Notices" })}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">Circulars &amp; term reminders</p>
        </button>

        <button
          type="button"
          onClick={() => navigate("/parent/consents")}
          className="card p-4 text-left hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
        >
          <ShieldCheck className="h-5 w-5 text-brand-800 mb-2" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
            {t("consents", { defaultValue: "Consents" })}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">ODPC permissions &amp; media</p>
        </button>
      </section>
    </div>
  );
}

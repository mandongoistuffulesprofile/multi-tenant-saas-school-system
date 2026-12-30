import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import Button from "../components/atoms/Button";
import { useToast } from "../components/toast/ToastProvider";
import { formatMoney } from "../lib/money";
import ThermalReceiptModal from "../components/ThermalReceiptModal";

// Money In — the bursar's daily landing. One screen for the continuous morning
// workflow: see money that came in, match it to invoices, handle exceptions,
// record manual payments, follow up on arrears.
// Every call below hits an endpoint already verified in the existing pages:
//   GET  /finance/mpesa/events        (FinanceMpesaPage:54)
//   GET  /finance/payments            (FinancePaymentsPage:50)
//   GET  /finance/invoices            (FinanceInvoicesPage:62)
//   POST /finance/payments            (FinancePaymentsPage:39)
//   POST /finance/reconciliation/transactions/{id}/match  (FinanceReconciliationPage:70)
type MpesaEvent = {
  event_id: string;
  trans_id: string;
  external_trans_id?: string;
  amount?: number;
  bill_ref?: string;
  msisdn_masked?: string;
  status?: string;
  transaction_date?: string;
  learner_id?: string;
  invoice_id?: string;
};
type Payment = {
  payment_id: string;
  learner_id?: string;
  learner_label?: string;
  amount?: number;
  source?: string;
  status?: string;
  created_at?: string;
  payment_reference?: string;
};
type Invoice = {
  invoice_id: string;
  invoice_number?: string;
  learner_id?: string;
  learner_label?: string;
  amount_outstanding?: number;
  total_amount?: number;
  status?: string;
};

export default function FinanceMoneyInPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState<MpesaEvent[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [learners, setLearners] = useState<{ id: string; label: string }[]>([]);
  // Manual payment form
  const [payModal, setPayModal] = useState(false);
  const [payForm, setPayForm] = useState({ learner_id: "", amount: "", source: "CASH", reference: "" });
  const [recording, setRecording] = useState(false);
  const [methods, setMethods] = useState([
    { code: "CASH", label: "Cash", is_active: true, requires_reference: false },
    { code: "BANK", label: "Bank transfer", is_active: true, requires_reference: false },
    { code: "CHEQUE", label: "Cheque", is_active: true, requires_reference: false },
    { code: "MPESA", label: "M-Pesa", is_active: true, requires_reference: false },
  ]);
  const [receiptData, setReceiptData] = useState<any | null>(null);
  // Match form (per unmatched M-Pesa event)
  const [matching, setMatching] = useState<Record<string, string>>({});
  const [matchingTxn, setMatchingTxn] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [eRes, pRes, iRes, lRes, mRes] = await Promise.all([
        api.get("/finance/mpesa/events", { params: { limit: 100, offset: 0 } }).catch(() => ({ data: [] })),
        api.get("/finance/payments", { params: { limit: 100, offset: 0 } }).catch(() => ({ data: [] })),
        api.get("/finance/invoices", { params: { limit: 200, offset: 0 } }).catch(() => ({ data: [] })),
        api.get("/learners").catch(() => ({ data: [] })),
        api.get("/finance/payment-methods").catch(() => ({ data: [] })),
      ]);
      const mRows: any[] = Array.isArray(mRes.data) ? mRes.data : [];
      const active = mRows.filter((m) => m.is_active && String(m.code).toUpperCase() !== "CREDIT");
      if (active.length > 0) {
        setMethods(active);
        setPayForm((f) => {
          if (active.some((m: any) => m.code === f.source)) return f;
          return { ...f, source: active[0].code };
        });
      }
      const allEvents: MpesaEvent[] = Array.isArray(eRes.data?.events) ? eRes.data.events : [];
      // Unmatched = no invoice link yet
      setEvents(allEvents.filter((e) => !e.invoice_id));
      const allPayments: Payment[] = Array.isArray(pRes.data) ? pRes.data : [];
      setPayments(allPayments);
      const allInvoices: Invoice[] = Array.isArray(iRes.data) ? iRes.data : [];
      setInvoices(allInvoices.filter((i) => isPositive(i.amount_outstanding) && String(i.status || "").toUpperCase() !== "PAID"));
      const allLearners = Array.isArray(lRes.data) ? lRes.data : [];
      setLearners(allLearners.map((l: any) => ({
        id: l.learner_id || l.id,
        label: `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() || (l.learner_id || l.id),
      })));
    } catch {
      toast(t("money_in.load_failed", { defaultValue: "Could not load Money In. Check your connection and retry." }), { type: "error" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const isPositive = (v: any) => v != null && Number(v) > 0;

  const unmatchedCount = events.filter((e) => !e.invoice_id).length;
  const failedCount = events.filter((e) => String(e.status || "").toUpperCase() === "FAILED").length;
  const collectedToday = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const outstandingTotal = invoices.reduce((sum, inv) => sum + (Number(inv.amount_outstanding) || 0), 0);

  const selectedMethod = methods.find((m) => m.code === payForm.source);

  const openReceipt = async (paymentId: string) => {
    try {
      const res = await api.get(`/finance/payments/${paymentId}/receipt`);
      setReceiptData(res.data);
    } catch {
      // The payment is saved; a failed receipt load can be retried from Payments.
    }
  };

  const recordPayment = async () => {
    const amount = parseFloat(payForm.amount);
    if (!payForm.learner_id || !Number.isFinite(amount) || amount <= 0) {
      toast(t("money_in.pick_amount", { defaultValue: "Select a learner and enter an amount greater than zero" }), { type: "error" });
      return;
    }
    if (selectedMethod?.requires_reference && !payForm.reference.trim()) {
      toast(`${selectedMethod.label} requires a reference`, { type: "error" });
      return;
    }
    setRecording(true);
    try {
      const res = await api.post("/finance/payments", {
        learner_id: payForm.learner_id,
        amount,
        source: payForm.source,
        payment_reference: payForm.reference || undefined,
      });
      toast(
        amount > outstandingTotal
          ? "Payment recorded. Any excess over the learner's fees is saved as credit."
          : t("money_in.recorded", { defaultValue: "Payment recorded" }),
        { type: "success" },
      );
      setPayModal(false);
      setPayForm({ learner_id: "", amount: "", source: methods.find((m) => m.is_active)?.code || "CASH", reference: "" });
      await load();
      if (res?.data?.payment_id) void openReceipt(res.data.payment_id);
    } catch (err: any) {
      toast(err.response?.data?.message || t("money_in.failed", { defaultValue: "Failed to record payment" }), { type: "error" });
    } finally {
      setRecording(false);
    }
  };

  const doMatch = async (txn: MpesaEvent) => {
    const invoiceId = matching[txn.trans_id];
    if (!invoiceId) {
      toast(t("money_in.select_invoice", { defaultValue: "Select an invoice" }), { type: "error" });
      return;
    }
    setMatchingTxn(txn.trans_id);
    try {
      await api.post(`/finance/reconciliation/transactions/${txn.trans_id}/match`, {
        invoice_id: invoiceId,
        amount: txn.amount || 0,
      });
      toast(t("money_in.matched", { ref: txn.external_trans_id || txn.trans_id }), { type: "success" });
      setMatching((m) => { const { [txn.trans_id]: _removed, ...rest } = m; return rest; });
      await load();
    } catch (e: any) {
      toast(e?.response?.data?.message || t("money_in.match_failed", { defaultValue: "Match failed" }), { type: "error" });
    } finally {
      setMatchingTxn(null);
    }
  };

  if (loading) return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 p-4">
        <Skeleton rows={6} columns={6} />
      </div>
    </ErrorBoundary>
  );

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 p-4">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-heading">{t("money_in.title", { defaultValue: "Money In" })}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("money_in.subtitle", { defaultValue: "Today's receipts, matches, and arrears follow-up" })}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              {t("common.refresh", { defaultValue: "Refresh" })}
            </Button>
          </div>

          {/* KPI strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4 mb-6">
            <div className="card p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{t("money_in.collected_today", { defaultValue: "Collected today" })}</div>
              <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">KES {formatMoney(collectedToday)}</div>
            </div>
            <div className="card p-4 border-l-4 border-amber-500 bg-amber-50 dark:bg-amber-950/40">
              <div className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">{t("money_in.unmatched", { defaultValue: "Unmatched receipts" })}</div>
              <div className="mt-1 text-2xl font-bold text-amber-900 dark:text-amber-300 tabular-nums">{unmatchedCount}</div>
              <p className="mt-1 text-xs text-amber-600 dark:text-amber-300">{t("money_in.unmatched_hint", { defaultValue: "Match to invoices below" })}</p>
            </div>
            <div className="card p-4 border-l-4 border-rose-500 bg-rose-50 dark:bg-rose-950/40">
              <div className="text-xs font-semibold uppercase tracking-wide text-rose-800 dark:text-rose-300">{t("money_in.failed", { defaultValue: "Failed" })}</div>
              <div className="mt-1 text-2xl font-bold text-rose-900 dark:text-rose-300 tabular-nums">{failedCount}</div>
              <p className="mt-1 text-xs text-rose-600 dark:text-rose-300">{t("money_in.failed_hint", { defaultValue: "Retry or flag" })}</p>
            </div>
            <div className="card p-4 border-l-4 border-rose-600 bg-rose-50 dark:bg-rose-950/40">
              <div className="text-xs font-semibold uppercase tracking-wide text-rose-900 dark:text-rose-300">{t("money_in.outstanding", { defaultValue: "Outstanding fees" })}</div>
              <div className="mt-1 text-2xl font-bold text-rose-900 dark:text-rose-300 tabular-nums">KES {formatMoney(outstandingTotal)}</div>
            </div>
          </div>

          {/* Section 1: Money In Queue (needs action) */}
          <section className="mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">{t("money_in.queue", { defaultValue: "Money In Queue" })}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t("money_in.queue_hint", { defaultValue: "Receipts waiting to be matched to an invoice" })}</p>
            </div>
            {events.length === 0 ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-6 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">{t("money_in.no_unmatched", { defaultValue: "No unmatched receipts" })}</p>
              </div>
            ) : (
              <DataTable
                data={events}
                columns={[
                  { key: "external_trans_id", header: t("money_in.receipt", { defaultValue: "Receipt" }), render: (r) => r.external_trans_id || r.trans_id },
                  { key: "amount", header: t("money_in.amount", { defaultValue: "Amount" }), render: (r) => r.amount != null ? `KES ${formatMoney(r.amount)}` : "—" },
                  { key: "bill_ref", header: t("money_in.bill_ref", { defaultValue: "Bill Ref" }) },
                  { key: "msisdn_masked", header: t("money_in.phone", { defaultValue: "Phone" }) },
                  {
                    key: "action",
                    header: t("money_in.action", { defaultValue: "Action" }),
                    sortable: false,
                    render: (r) => (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          className="text-xs border border-gray-300 dark:border-slate-700 rounded px-2 py-1 max-w-[240px]"
                          value={matching[r.trans_id] || ""}
                          onChange={(e) => setMatching((m) => ({ ...m, [r.trans_id]: e.target.value }))}
                        >
                          <option value="">{t("money_in.select_invoice", { defaultValue: "Select invoice" })}</option>
                          {invoices.map((inv) => (
                            <option key={inv.invoice_id} value={inv.invoice_id}>
                              {inv.invoice_number || inv.invoice_id} · KES {formatMoney(inv.amount_outstanding || 0)} outstanding
                            </option>
                          ))}
                        </select>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={matchingTxn === r.trans_id}
                          disabled={!matching[r.trans_id] || matchingTxn === r.trans_id}
                          onClick={() => doMatch(r)}
                        >
                          {t("money_in.match", { defaultValue: "Match" })}
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </section>

          {/* Section 2: Record Payment (manual) */}
          <section className="mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">{t("money_in.record_manual", { defaultValue: "Record Payment" })}</h3>
              <button
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 transition"
                onClick={() => setPayModal(true)}
              >
                {t("money_in.new_payment", { defaultValue: "+ New Payment" })}
              </button>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4">
              <div className="text-sm text-slate-500 dark:text-slate-400 mb-3">
                {t("money_in.record_manual_hint", { defaultValue: "Cash, bank transfer, cheque, or M-Pesa paid directly at the office. Allocates to the learner's oldest unpaid invoice." })}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">{t("money_in.learner", { defaultValue: "Learner" })}</label>
                  <select
                    className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                    value={payForm.learner_id}
                    onChange={(e) => setPayForm({ ...payForm, learner_id: e.target.value })}
                  >
                    <option value="">{t("money_in.select_learner", { defaultValue: "Select learner…" })}</option>
                    {learners.map((l) => (
                      <option key={l.id} value={l.id}>{l.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">{t("money_in.amount", { defaultValue: "Amount (KES)" })}</label>
                  <input
                    className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                    type="number"
                    min="1"
                    step="0.01"
                    value={payForm.amount}
                    onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">{t("money_in.method", { defaultValue: "Method" })}</label>
                  <select
                    className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                    value={payForm.source}
                    onChange={(e) => setPayForm({ ...payForm, source: e.target.value })}
                  >
                    {methods.map((m) => (
                      <option key={m.code} value={m.code}>{m.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">
                    {t("money_in.reference", { defaultValue: selectedMethod?.requires_reference ? "Reference (required)" : "Reference" })}
                  </label>
                  <input
                    className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                    type="text"
                    value={payForm.reference}
                    onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                    required={Boolean(selectedMethod?.requires_reference)}
                    placeholder="Receipt no. or M-Pesa code"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    className="w-full btn-primary"
                    disabled={recording}
                    onClick={recordPayment}
                  >
                    {recording ? t("common.recording", { defaultValue: "Recording…" }) : t("common.record", { defaultValue: "Record" })}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Recent payments */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">{t("money_in.recent", { defaultValue: "Recent Payments" })}</h3>
            </div>
            {payments.length === 0 ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-6 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">{t("money_in.no_payments", { defaultValue: "No payments recorded yet" })}</p>
              </div>
            ) : (
              <DataTable
                data={payments.slice(0, 20)}
                columns={[
                  { key: "created_at", header: t("money_in.date", { defaultValue: "Date" }), render: (r) => r.created_at ? new Date(r.created_at).toLocaleDateString() : "—" },
                  { key: "learner_label", header: t("money_in.learner", { defaultValue: "Learner" }), render: (r) => r.learner_label || r.learner_id || "—" },
                  { key: "amount", header: t("money_in.amount", { defaultValue: "Amount" }), render: (r) => r.amount != null ? `KES ${formatMoney(r.amount)}` : "—" },
                  { key: "source", header: t("money_in.method", { defaultValue: "Method" }) },
                  { key: "status", header: t("money_in.status", { defaultValue: "Status" }) },
                ]}
              />
            )}
          </section>
        </div>

        {/* Record Payment Modal */}
        <Dialog
          open={payModal}
          onClose={() => setPayModal(false)}
          title={t("money_in.new_payment", { defaultValue: "Record Payment" })}
          className="max-w-md"
        >
          <form onSubmit={(e) => { e.preventDefault(); recordPayment(); }}>
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("money_in.learner", { defaultValue: "Learner" })}</label>
              <select
                className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                value={payForm.learner_id}
                onChange={(e) => setPayForm({ ...payForm, learner_id: e.target.value })}
                required
              >
                <option value="">{t("money_in.select_learner", { defaultValue: "Select learner…" })}</option>
                {learners.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("money_in.amount", { defaultValue: "Amount (KES)" })}</label>
              <input
                className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                type="number"
                min="1"
                step="0.01"
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                required
              />
            </div>
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("money_in.method", { defaultValue: "Method" })}</label>
              <select
                className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                value={payForm.source}
                onChange={(e) => setPayForm({ ...payForm, source: e.target.value })}
              >
                {methods.map((m) => (
                  <option key={m.code} value={m.code}>{m.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("money_in.reference", { defaultValue: selectedMethod?.requires_reference ? "Reference (required)" : "Reference (optional)" })}</label>
              <input
                className="w-full border border-gray-300 dark:border-slate-700 rounded px-3 py-2 text-sm"
                type="text"
                required={Boolean(selectedMethod?.requires_reference)}
                value={payForm.reference}
                onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                placeholder={t("money_in.reference_placeholder", { defaultValue: "e.g. receipt no. or M-Pesa code" })}
              />
            </div>
            <div className="flex justify-end gap-2 pt-4 border-t">
              <button type="button" className="px-4 py-2 rounded-lg border border-gray-300 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900" onClick={() => setPayModal(false)}>
                {t("common.cancel", { defaultValue: "Cancel" })}
              </button>
              <button type="submit" className="btn-primary" disabled={recording}>
                {recording ? t("common.recording", { defaultValue: "Recording…" }) : t("common.record", { defaultValue: "Record" })}
              </button>
            </div>
          </form>
        </Dialog>

        <ThermalReceiptModal
          isOpen={receiptData !== null}
          onClose={() => setReceiptData(null)}
          receipt={receiptData}
        />
      </div>
    </ErrorBoundary>
  );
}

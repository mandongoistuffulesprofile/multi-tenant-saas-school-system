import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import ViewState from "../components/organisms/ViewState";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { downloadCsv } from "../lib/csv";
import { formatMoney } from "../lib/money";
import ThermalReceiptModal from "../components/ThermalReceiptModal";

// Shown when another clerk is mid-settlement on the same invoice. Kept next to
// the form rather than taken from the 409 body, which is English.
const DEFAULT_METHODS = [
  { code: "CASH", label: "Cash", is_active: true, requires_reference: false, instructions: "", sort_order: 10 },
  { code: "BANK", label: "Bank transfer", is_active: true, requires_reference: false, instructions: "", sort_order: 20 },
  { code: "CHEQUE", label: "Cheque", is_active: true, requires_reference: false, instructions: "", sort_order: 30 },
  { code: "MPESA", label: "M-Pesa", is_active: true, requires_reference: false, instructions: "", sort_order: 40 },
  { code: "CREDIT", label: "Credit / bursary", is_active: true, requires_reference: false, instructions: "", sort_order: 50 },
];

export default function FinancePaymentsPage() {
  const [payModal, setPayModal] = useState(false);
  const [learners, setLearners] = useState<{ id: string; label: string; outstanding: number }[]>([]);
  const [payForm, setPayForm] = useState({ learner_id: "", amount: "", payment_method: "CASH", reference: "" });
  const [methods, setMethods] = useState(DEFAULT_METHODS);
  const [methodsOpen, setMethodsOpen] = useState(false);
  const [methodsDraft, setMethodsDraft] = useState(DEFAULT_METHODS);
  const [savingMethods, setSavingMethods] = useState(false);
  const [receiptData, setReceiptData] = useState<any | null>(null);
  const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  // A 409 INVOICE_BUSY is not a failure: another clerk was mid-settlement on the
  // same invoice. Keep the form as typed and offer the same request again.
  const [invoiceBusy, setInvoiceBusy] = useState<string | null>(null);
  // Reversing a receipt is a money-visible action, so it needs an explicit
  // target and a written reason rather than a one-click undo.
  const [reverseTarget, setReverseTarget] = useState<any | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reversing, setReversing] = useState(false);

  const learnerName = (id: string) => learners.find((l) => l.id === id)?.label || null;

  const openReceipt = async (paymentId: string) => {
    if (!paymentId) return;
    setReceiptLoadingId(paymentId);
    try {
      const res = await api.get(`/finance/payments/${paymentId}/receipt`);
      setReceiptData(res.data);
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not load this receipt", { type: "error" });
    } finally {
      setReceiptLoadingId(null);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    await recordPayment();
  };

  const recordPayment = async () => {
    const amount = parseFloat(payForm.amount);
    if (!payForm.learner_id || !Number.isFinite(amount) || amount <= 0) {
      toast(t("finance.payments.pick_amount", { defaultValue: "Select a learner and enter an amount greater than zero" }), { type: "error" });
      return;
    }
    const selectedMethod = methods.find((m) => m.code === payForm.payment_method);
    if (!selectedMethod || !selectedMethod.is_active) {
      toast("Choose an active payment method", { type: "error" });
      return;
    }
    if (selectedMethod.requires_reference && !payForm.reference.trim()) {
      toast(`${selectedMethod.label} requires a reference`, { type: "error" });
      return;
    }
    setRecording(true);
    setInvoiceBusy(null);
    try {
      const res = await api.post("/finance/payments", {
        learner_id: payForm.learner_id,
        amount,
        // The payments table column is `source` (CASH/BANK/CHEQUE/MPESA) and
        // the human receipt reference is `payment_reference`.
        source: payForm.payment_method,
        payment_reference: payForm.reference || undefined,
      });
      const excess = Number(res?.data?.prepayment ?? res?.data?.overpayment ?? 0);
      if (excess > 0) {
        toast(`Payment recorded. KES ${formatMoney(excess)} excess is saved as learner credit; use Fee Refunds if the payer wants it back.`, {
          type: "success",
        });
      } else {
        toast(t("finance.payments.recorded", { defaultValue: "Payment recorded" }), { type: "success" });
      }
      setPayModal(false);
      const fallbackMethod = methods.find((m) => m.is_active)?.code || "CASH";
      setPayForm({ learner_id: "", amount: "", payment_method: fallbackMethod, reference: "" });
      setPage(1);
      loadPayments(1, searchQ);
      if (res?.data?.payment_id) {
        void openReceipt(res.data.payment_id);
      }
    } catch (err: any) {
      const status = err.response?.status;
      const code = err.response?.data?.code;
      if (status === 409 && code === "PAYMENT_METHOD_DISABLED") {
        toast("This payment method is switched off in finance settings.", { type: "error" });
        return;
      }
      if (status === 409 && code === "INVOICE_BUSY") {
        // The payment was refused, not lost: nothing was committed, so repeating
        // the same form cannot double-count. Say so and keep the dialog open.
        // The backend's message is English; the desk speaks Swahili, so the text
        // the clerk reads is ours. The code is what we react to.
        setInvoiceBusy(
          t("finance.payments.invoice_busy", {
            defaultValue:
              "Another payment is being applied to this invoice right now. Try again in a moment.",
          }),
        );
        return;
      }
      const fe = err.response?.data?.field_errors;
      toast(
        fe?.[0]?.message ||
          err.response?.data?.message ||
          t("finance.payments.failed", { defaultValue: "Failed to record payment" }),
        { type: "error" },
      );
    } finally {
      setRecording(false);
    }
  };

  const PAGE_SIZE = 50;
  const [payments, setPayments] = useState<any[]>([]);
  const [selectedPayments, setSelectedPayments] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [searchQ, setSearchQ] = useState("");
  const { t } = useTranslation();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  // Deep links (PWA shortcut, /finance/record alias) open the record dialog,
  // then strip the action so closing it does not reopen on the next render.
  useEffect(() => {
    if (searchParams.get("action") !== "record") return;
    setPayModal(true);
    const next = new URLSearchParams(searchParams);
    next.delete("action");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // The server pages the receipts: 50 rows at a time with the real total in
  // X-Total-Count, so a busy school never loads its whole ledger at once.
  const loadPayments = useCallback((pageNumber: number, search: string) => {
    setLoadFailed(false);
    api
      .get("/finance/payments", {
        params: {
          limit: PAGE_SIZE,
          offset: (pageNumber - 1) * PAGE_SIZE,
          ...(search.trim() ? { q: search.trim() } : {}),
        },
      })
      .then((res) => {
        const rows = Array.isArray(res.data) ? res.data : [];
        const headerTotal = Number(res.headers?.["x-total-count"]);
        setPayments(rows);
        setTotal(Number.isFinite(headerTotal) && headerTotal >= 0 ? headerTotal : rows.length);
        setLoading(false);
      })
      .catch(() => {
        // An empty table would read as "no payments yet". Say the load failed.
        setLoadFailed(true);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadPayments(page, searchQ);
  }, [page, searchQ, loadPayments]);

  const handleReverse = async () => {
    if (!reverseTarget) return;
    const reason = reverseReason.trim();
    if (reason.length < 5) {
      toast("Give a reason for the reversal", { type: "error" });
      return;
    }
    setReversing(true);
    try {
      await api.post(`/finance/payments/${reverseTarget.payment_id}/reverse`, { reason });
      toast("Receipt reversed", { type: "success" });
      setReverseTarget(null);
      setReverseReason("");
      loadPayments(page, searchQ);
    } catch (err: any) {
      // The API refuses while the receipt's prepayment has been spent; show
      // that sentence rather than a generic failure.
      toast(err.response?.data?.message || "Failed to reverse receipt", { type: "error" });
    } finally {
      setReversing(false);
    }
  };

  const loadMethods = useCallback(() => {
    api.get("/finance/payment-methods")
      .then((res) => {
        const rows = Array.isArray(res.data) && res.data.length > 0 ? res.data : DEFAULT_METHODS;
        setMethods(rows);
        setPayForm((f) => {
          const current = rows.find((m: any) => m.code === f.payment_method);
          if (current?.is_active) return f;
          return { ...f, payment_method: rows.find((m: any) => m.is_active)?.code || "CASH" };
        });
      })
      .catch(() => {
        setMethods(DEFAULT_METHODS);
      });
  }, []);

  useEffect(() => {
    loadMethods();
    Promise.all([
      api.get("/learners", { params: { limit: 200, status: "ACTIVE" } }),
      // Invoices let the clerk see each learner's outstanding balance and
      // pre-fill the amount, so a parent pays the full balance in one go.
      api.get("/finance/invoices", { params: { limit: 500, offset: 0 } }).catch(() => ({ data: [] })),
    ])
      .then(([lRes, iRes]) => {
        const rows: any[] = Array.isArray(lRes.data) ? lRes.data : [];
        const invoices: any[] = Array.isArray(iRes.data) ? iRes.data : [];
        const outstandingByLearner: Record<string, number> = {};
        for (const inv of invoices) {
          if (String(inv.status || "").toUpperCase() === "PAID") continue;
          const owed = Number(inv.amount_outstanding || 0);
          if (owed > 0 && inv.learner_id) {
            outstandingByLearner[inv.learner_id] = (outstandingByLearner[inv.learner_id] || 0) + owed;
          }
        }
        setLearners(
          rows.map((l) => ({
            id: l.learner_id,
            label: `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() || l.learner_id,
            outstanding: outstandingByLearner[l.learner_id] || 0,
          })),
        );
      })
      .catch(() => setLearners([]));
  }, [loadMethods]);

  const activeMethods = methods.filter((m) => m.is_active);
  const selectedMethodConfig = methods.find((m) => m.code === payForm.payment_method);

  const openMethodsSettings = () => {
    setMethodsDraft(methods);
    setMethodsOpen(true);
  };

  const saveMethods = async () => {
    if (!methodsDraft.some((m) => m.is_active)) {
      toast("Keep at least one payment method active", { type: "error" });
      return;
    }
    setSavingMethods(true);
    try {
      const res = await api.put("/finance/payment-methods", { methods: methodsDraft });
      const rows = Array.isArray(res.data) && res.data.length > 0 ? res.data : methodsDraft;
      setMethods(rows);
      const fallback = rows.find((m: any) => m.is_active)?.code || "CASH";
      setPayForm((f) => {
        const current = rows.find((m: any) => m.code === f.payment_method);
        return current?.is_active ? f : { ...f, payment_method: fallback };
      });
      toast("Payment methods saved", { type: "success" });
      setMethodsOpen(false);
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not save payment methods", { type: "error" });
    } finally {
      setSavingMethods(false);
    }
  };

  const updateMethodDraft = (code: string, patch: Partial<(typeof DEFAULT_METHODS)[number]>) => {
    setMethodsDraft((rows) => rows.map((m) => (m.code === code ? { ...m, ...patch } : m)));
  };

  const selectedLearner = learners.find((l) => l.id === payForm.learner_id);
  const outstanding = selectedLearner?.outstanding || 0;

  const handleExport = (format: "csv" | "xlsx") => {
    const url = `/exports/payments?format=${format}`;
    api.get(url, { responseType: "blob" }).then((r) => {
      const blob = new Blob([r.data]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `payments.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    }).catch(() => toast("Export failed", { type: "error" }));
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-heading">{t("finance.payments.title", { defaultValue: "Payments" })}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-secondary" onClick={openMethodsSettings} type="button">
                Payment methods
              </button>
              <button className="btn-primary" onClick={() => setPayModal(true)}>
                {t("finance.payments.record", { defaultValue: "Record Payment" })}
              </button>
              <button className="btn-secondary" onClick={() => handleExport("csv")} type="button">
                Export CSV
              </button>
              <button className="btn-secondary" onClick={() => handleExport("xlsx")} type="button">
                Export XLSX
              </button>
            </div>
          </div>
          {loading ? (
            <Skeleton rows={5} columns={5} />
          ) : loadFailed && payments.length === 0 ? (
            <ViewState state="error" onRetry={() => loadPayments(page, searchQ)} />
          ) : (
            <DataTable
              data={payments}
              keyField="payment_id"
              searchable
              searchPlaceholder="Search receipts, M-Pesa code or learner…"
              searchValue={searchQ}
              onSearchChange={(value) => {
                setSearchQ(value);
                setPage(1);
              }}
              selectable
              selectedKeys={selectedPayments}
              onSelectionChange={setSelectedPayments}
              emptyKind={searchQ.trim() ? "no-results" : "first-use"}
              bulkActions={
                <button
                  type="button"
                  className="btn-secondary px-3 py-1.5 text-xs"
                  onClick={() => {
                    // A bursar reconciles a handful of receipts at a time, so the
                    // export follows the ticked rows, not the whole list.
                    const rows = payments.filter((p) =>
                      selectedPayments.includes(String(p.payment_id)),
                    );
                    downloadCsv(
                      "payments-selected.csv",
                      ["Reference", "Learner", "Method", "Amount", "Status"],
                      rows.map((r) => [
                        r.payment_reference,
                        r.learner_label || learnerName(r.learner_id) || r.learner_id,
                        r.source,
                        r.amount,
                        r.status,
                      ]),
                    );
                  }}
                >
                  Export selected
                </button>
              }
              emptyMessage={t("finance.payments.none", { defaultValue: "No payments found" })}
              columns={[
                { key: "payment_reference", header: "Reference" },
                { key: "learner_id", header: "Learner", render: (r) => r.learner_label || learnerName(r.learner_id) || r.learner_id || "—" },
                { key: "source", header: "Method" },
                { key: "amount", header: "Amount", render: (r) => r.amount != null ? `KES ${r.amount}` : "—" },
                { key: "status", header: "Status" },
                {
                  key: "actions",
                  header: "",
                  render: (r) => (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        className="text-sm font-medium text-brand-800 hover:underline disabled:opacity-50"
                        disabled={receiptLoadingId === r.payment_id}
                        onClick={() => openReceipt(r.payment_id)}
                      >
                        {receiptLoadingId === r.payment_id ? "Loading…" : "Receipt"}
                      </button>
                      {r.status === "COMPLETED" && (
                        <button
                          type="button"
                          className="text-sm font-medium text-danger-700 hover:underline"
                          onClick={() => {
                            setReverseTarget(r);
                            setReverseReason("");
                          }}
                        >
                          Reverse
                        </button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          )}
          {total > PAGE_SIZE && (
            <div className="mt-3 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="btn-secondary px-3 py-1 text-xs"
                  disabled={page <= 1}
                  onClick={() => setPage(Math.max(1, page - 1))}
                >
                  Previous
                </button>
                <span className="px-2 tabular-nums">Page {page} of {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
                <button
                  type="button"
                  className="btn-secondary px-3 py-1 text-xs"
                  disabled={page >= Math.ceil(total / PAGE_SIZE)}
                  onClick={() => setPage(Math.min(Math.ceil(total / PAGE_SIZE), page + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          )}
          <Dialog
            open={payModal}
            onClose={() => setPayModal(false)}
            title={t("finance.payments.record", { defaultValue: "Record Payment" })}
            className="max-w-md"
          >
                <form onSubmit={handleRecordPayment} className="space-y-4">
                  <label className="block">
                    <span className="label">
                      {t("finance.payments.learner", { defaultValue: "Learner" })}
                      <HelpTip
                        text={t("finance.payments.learner_help", {
                          defaultValue:
                            "Only active learners in this school are listed. The receipt is posted against this learner's account.",
                        })}
                      />
                    </span>
                    <select
                      required
                      value={payForm.learner_id}
                      onChange={(e) => {
                        const id = e.target.value;
                        const owed = learners.find((l) => l.id === id)?.outstanding || 0;
                        setPayForm({ ...payForm, learner_id: id, amount: id && owed > 0 ? String(owed) : "" });
                      }}
                      className="input-field"
                    >
                      <option value="">{t("finance.payments.select_learner", { defaultValue: "Select learner…" })}</option>
                      {learners.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label} {l.outstanding > 0 ? `— owes KES ${formatMoney(l.outstanding)}` : ""}
                        </option>
                      ))}
                    </select>
                    {selectedLearner && selectedLearner.outstanding > 0 && (
                      <p className="text-xs text-danger-700 mt-1">Outstanding balance: KES {formatMoney(selectedLearner.outstanding)}</p>
                    )}
                  </label>
                  <label className="block">
                    <span className="label">
                      {t("finance.payments.amount", { defaultValue: "Amount (KES)" })}
                      <HelpTip
                        text={t("finance.payments.amount_help", {
                          defaultValue:
                            "The payment is allocated to this learner's oldest unpaid invoice. Any excess is saved as learner credit and can be refunded through the approval workflow.",
                        })}
                      />
                    </span>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      required
                      value={payForm.amount}
                      onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                      placeholder={outstanding > 0 ? `e.g. ${formatMoney(outstanding)}` : "e.g. 500.00"}
                      className="input-field"
                    />
                  </label>
                  <label className="block">
                    <span className="label">{t("finance.payments.method", { defaultValue: "Method" })}</span>
                    <select
                      value={payForm.payment_method}
                      onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}
                      className="input-field"
                    >
                      {activeMethods.length === 0 && <option value="">No active payment methods</option>}
                      {activeMethods.map((m) => (
                        <option key={m.code} value={m.code}>{m.label}</option>
                      ))}
                    </select>
                    {selectedMethodConfig?.instructions && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{selectedMethodConfig.instructions}</p>
                    )}
                  </label>
                  <label className="block">
                    <span className="label">
                      {t("finance.payments.reference", { defaultValue: selectedMethodConfig?.requires_reference ? "Reference (required)" : "Reference (optional)" })}
                      <HelpTip
                        text={t("finance.payments.reference_help", {
                          defaultValue:
                            "Use the M-Pesa code, bank slip or receipt number. Unique M-Pesa transaction IDs are protected against duplicate posting.",
                        })}
                      />
                    </span>
                    <input
                      type="text"
                      required={Boolean(selectedMethodConfig?.requires_reference)}
                      value={payForm.reference}
                      onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                      placeholder={t("finance.payments.reference_placeholder", { defaultValue: "e.g. receipt no. or M-Pesa code" })}
                      className="input-field"
                    />
                  </label>
                  {invoiceBusy && (
                    <div
                      role="status"
                      className="rounded-lg border border-warning-500/30 bg-warning-50 p-3 text-xs text-warning-700 flex flex-wrap items-center justify-between gap-2"
                    >
                      <p className="font-medium">{invoiceBusy}</p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => recordPayment()}
                          disabled={recording}
                          className="btn-primary text-xs px-3 py-1.5"
                        >
                          {recording
                            ? t("finance.payments.sending", { defaultValue: "Sending…" })
                            : t("finance.payments.retry", { defaultValue: "Try again" })}
                        </button>
                        <button
                          type="button"
                          onClick={() => setInvoiceBusy(null)}
                          className="btn-secondary text-xs px-3 py-1.5"
                        >
                          {t("finance.payments.dismiss", { defaultValue: "Dismiss" })}
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 pt-4 pb-1">
                    <button type="button" onClick={() => setPayModal(false)} className="btn-secondary">
                      {t("finance.payments.cancel", { defaultValue: "Cancel" })}
                    </button>
                    <button type="submit" className="btn-primary" disabled={recording}>
                      {recording
                        ? t("finance.payments.recording", { defaultValue: "Recording…" })
                        : t("finance.payments.submit", { defaultValue: "Record" })}
                    </button>
                  </div>
                </form>
          </Dialog>

          <ThermalReceiptModal
            isOpen={receiptData !== null}
            onClose={() => setReceiptData(null)}
            receipt={receiptData}
          />

          <Dialog
            open={methodsOpen}
            onClose={() => setMethodsOpen(false)}
            title="Accepted payment methods"
            className="max-w-lg"
          >
            <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">
              Switch off methods the desk does not accept. Only active methods appear when recording a payment.
              A required reference blocks a payment with no slip, cheque number or M-Pesa code.
            </p>
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {methodsDraft.map((m) => (
                <div key={m.code} className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={m.is_active}
                      onChange={(e) => updateMethodDraft(m.code, { is_active: e.target.checked })}
                    />
                    <span>{m.code}</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <span>Receipt label</span>
                      <input
                        type="text"
                        maxLength={80}
                        value={m.label}
                        onChange={(e) => updateMethodDraft(m.code, { label: e.target.value })}
                        className="input-field"
                      />
                    </label>
                    <label className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <span>Instructions (optional)</span>
                      <input
                        type="text"
                        value={m.instructions}
                        onChange={(e) => updateMethodDraft(m.code, { instructions: e.target.value })}
                        className="input-field"
                        placeholder="e.g. write M-Pesa code"
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={m.requires_reference}
                      onChange={(e) => updateMethodDraft(m.code, { requires_reference: e.target.checked })}
                    />
                    <span>Require a payment reference</span>
                  </label>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-100 dark:border-slate-700 pt-4 mt-4">
              <button type="button" className="btn-secondary" onClick={() => setMethodsOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={saveMethods} disabled={savingMethods}>
                {savingMethods ? "Saving…" : "Save methods"}
              </button>
            </div>
          </Dialog>

          <Dialog
            open={reverseTarget !== null}
            onClose={() => setReverseTarget(null)}
            title="Reverse receipt"
            className="max-w-md"
          >
            <p className="mb-3 text-sm text-slate-700 dark:text-slate-200">
              This voids the receipt
              {reverseTarget?.payment_reference ? ` ${reverseTarget.payment_reference}` : ""} and
              restores the fee lines it settled. Nothing is deleted: a reversing entry is posted
              against each allocation, and the learner's arrears reappear.
            </p>
            <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
              If part of this receipt was held as prepayment and has since been spent on other
              lines, the reversal is refused — reverse those applications first.
            </p>
            <label className="mb-3 block">
              <span className="label">Reason</span>
              <textarea
                required
                rows={3}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g. cheque returned unpaid"
                className="input-field"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 pt-4">
              <Button variant="secondary" onClick={() => setReverseTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={handleReverse}
                disabled={reversing}
                loading={reversing}
              >
                {reversing ? "Reversing…" : "Reverse receipt"}
              </Button>
            </div>
          </Dialog>
        </div>
      </div>
    </ErrorBoundary>
  );
}

import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import ViewState from "../components/organisms/ViewState";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { formatMoney } from "../lib/money";

function creditStatusLabel(status?: string) {
  switch (String(status || "").toUpperCase()) {
    case "APPLIED":
      return "Used on fees";
    case "PARTIALLY_APPLIED":
      return "Partly used";
    case "REFUNDED":
      return "Refunded";
    case "VOID":
      return "Void";
    default:
      return "Available";
  }
}

function creditStatusVariant(status?: string): "default" | "success" | "info" | "warning" | "danger" {
  switch (String(status || "").toUpperCase()) {
    case "APPLIED":
      return "success";
    case "PARTIALLY_APPLIED":
      return "info";
    case "REFUNDED":
      return "default";
    case "VOID":
      return "danger";
    default:
      return "warning";
  }
}

export default function FinanceCreditsPage() {
  const [credits, setCredits] = useState<any[]>([]);
  const [learners, setLearners] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const { toast } = useToast();
  const navigate = useNavigate();

  const creditFormInit = () => ({
    learner_id: "",
    amount: "",
    reason: "",
    expires_at: "",
  });
  const [creditForm, setCreditForm] = useState(creditFormInit());

  const loadAll = useCallback(() => {
    setLoadFailed(false);
    return Promise.all([
      api.get("/finance/credits"),
      api.get("/learners").catch(() => ({ data: [] })),
    ])
      .then(([credRes, lrnRes]) => {
        setCredits(Array.isArray(credRes.data) ? credRes.data : []);
        const lrnRows: any[] = Array.isArray(lrnRes.data) ? lrnRes.data : [];
        setLearners(
          lrnRows.map((l) => ({
            id: l.learner_id,
            label:
              `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() ||
              l.learner_id,
          })),
        );
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const learnerName = (id: string) => learners.find((l) => l.id === id)?.label || id || "—";

  const handleCreateCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(creditForm.amount);
    if (!creditForm.learner_id || !Number.isFinite(amount) || amount <= 0 || !creditForm.reason.trim()) {
      toast("Select a learner, enter a KES amount above zero, and explain the credit reason.", {
        type: "error",
      });
      return;
    }
    setCreating(true);
    try {
      await api.post("/finance/credits", {
        learner_id: creditForm.learner_id,
        amount,
        currency: "KES",
        reason: creditForm.reason.trim(),
        expires_at: creditForm.expires_at || undefined,
      });
      toast(
        `Added KES ${formatMoney(amount)} credit to ${learnerName(creditForm.learner_id)}. It applies to open invoices and future term bills.`,
        { title: "Credit note issued", type: "success" },
      );
      setModalOpen(false);
      setCreditForm(creditFormInit());
      await loadAll();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create credit note.", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  const totalAvailable = credits.reduce((sum, c) => sum + Number(c.refundable_amount || 0), 0);
  const totalUsed = credits.reduce((sum, c) => sum + Number(c.applied_amount || 0), 0);
  const totalRefunded = credits.reduce((sum, c) => sum + Number(c.refunded_amount || 0), 0);

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-display">Fee Credits &amp; Overpayments</h1>
            <p className="text-body">
              Money paid above the learner's fees is saved here as credit automatically. Credits pay the
              next open or future invoice, or can be refunded through an approval workflow.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => navigate("/finance/payments?action=record")}>
              Record a payment
            </Button>
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              Issue Credit Note
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40/60 p-4">
            <p className="text-xs uppercase tracking-wide text-amber-800 dark:text-amber-300">Available to use or refund</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-amber-900 dark:text-amber-300">KES {formatMoney(totalAvailable)}</p>
            <p className="text-xs text-amber-800 dark:text-amber-300/80">Unapplied credit, minus money reserved by refund requests</p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Used on fees</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">KES {formatMoney(totalUsed)}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Applied to open invoice lines</p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Refunded to payers</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">KES {formatMoney(totalRefunded)}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Paid out after administrator approval</p>
          </div>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={6} />
        ) : loadFailed ? (
          <ViewState state="error" onRetry={() => { setLoading(true); loadAll(); }} />
        ) : (
          <DataTable
            data={credits}
            emptyMessage="No credits yet. An overpayment recorded at the Payments desk becomes a credit here automatically."
            columns={[
              {
                key: "credit_id",
                header: "Reference",
                render: (r) => (
                  <div>
                    <div className="font-mono text-xs">{String(r.credit_id || "").slice(0, 8) || "—"}</div>
                    {r.source_payment_id ? (
                      <div className="text-[11px] text-gray-500 dark:text-slate-400">From overpayment</div>
                    ) : (
                      <div className="text-[11px] text-gray-500 dark:text-slate-400">Manual credit note</div>
                    )}
                  </div>
                ),
              },
              { key: "learner_id", header: "Learner", render: (r) => learnerName(r.learner_id) },
              {
                key: "reason",
                header: "Reason",
                render: (r) => (
                  <span className="text-sm">
                    {r.reason === "UNAPPLIED_RECEIPT" ? "Overpayment held as credit" : r.reason || "—"}
                  </span>
                ),
              },
              {
                key: "amount",
                header: "Credit",
                render: (r) => (
                  <span className="tabular-nums font-medium">
                    {r.currency || "KES"} {formatMoney(r.amount)}
                  </span>
                ),
              },
              {
                key: "applied_amount",
                header: "Used on fees",
                render: (r) => <span className="tabular-nums">KES {formatMoney(r.applied_amount || 0)}</span>,
              },
              {
                key: "refunded_amount",
                header: "Refunded",
                render: (r) => <span className="tabular-nums">KES {formatMoney(r.refunded_amount || 0)}</span>,
              },
              {
                key: "refundable_amount",
                header: "Available",
                render: (r) => {
                  const available = Number(r.refundable_amount || 0);
                  const reserved = Number(r.reserved_amount || 0);
                  return (
                    <div>
                      <span className={`tabular-nums font-medium ${available > 0 ? "text-success" : "text-slate-500 dark:text-slate-400"}`}>
                        KES {formatMoney(available)}
                      </span>
                      {reserved > 0 && (
                        <div className="text-[11px] text-warning-700">KES {formatMoney(reserved)} reserved for refund</div>
                      )}
                    </div>
                  );
                },
              },
              {
                key: "status",
                header: "Status",
                render: (r) => (
                  <Badge variant={creditStatusVariant(r.status)}>{creditStatusLabel(r.status)}</Badge>
                ),
              },
              {
                key: "actions",
                header: "",
                sortable: false,
                render: (r) =>
                  Number(r.refundable_amount || 0) > 0 ? (
                    <button
                      type="button"
                      className="text-xs font-medium text-brand-800 hover:underline"
                      onClick={() => navigate(`/finance/refunds?credit_id=${encodeURIComponent(r.credit_id)}`)}
                    >
                      Request refund
                    </button>
                  ) : (
                    <span className="text-xs text-gray-400 dark:text-slate-400">—</span>
                  ),
              },
            ]}
          />
        )}

        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Issue credit note" className="max-w-lg">
          <form onSubmit={handleCreateCredit} className="space-y-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Use a credit note for a fee waiver, billing correction or sponsor credit. For money a parent
              paid above the fees, record the payment at the Payments desk: the excess becomes a credit
              automatically.
            </div>

            <FormField
              label={
                <span className="inline-flex items-center gap-1">
                  Learner
                  <HelpTip text="The credit belongs to this learner's fee account and pays their open invoices first." />
                </span>
              }
              required
            >
              <select
                required
                className="input-field"
                value={creditForm.learner_id}
                onChange={(e) => setCreditForm({ ...creditForm, learner_id: e.target.value })}
              >
                <option value="">Select learner…</option>
                {learners.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Credit Amount (KES)" required>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                required
                placeholder="e.g. 2500"
                value={creditForm.amount}
                onChange={(e) => setCreditForm({ ...creditForm, amount: e.target.value })}
              />
            </FormField>

            <FormField label="Reason" required helper="Shown on the parent fee statement and the audit trail.">
              <Input
                required
                value={creditForm.reason}
                onChange={(e) => setCreditForm({ ...creditForm, reason: e.target.value })}
                placeholder="e.g. Staff child discount approved by the board"
              />
            </FormField>

            <FormField label="Expires On (optional)" helper="Leave blank if the credit stays valid until used.">
              <Input
                type="date"
                value={creditForm.expires_at}
                onChange={(e) => setCreditForm({ ...creditForm, expires_at: e.target.value })}
              />
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button variant="secondary" type="button" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={creating}>
                Issue credit note
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}

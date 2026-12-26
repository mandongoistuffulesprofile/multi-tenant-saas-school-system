import { useState, useEffect } from "react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { formatMoney } from "../lib/money";

export default function FinanceCreditsPage() {
  const [credits, setCredits] = useState<any[]>([]);
  const [learners, setLearners] = useState<{ id: string; label: string }[]>([]);
  const [payments, setPayments] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const { toast } = useToast();

  const creditFormInit = () => ({
    learner_id: "",
    amount: "",
    reason: "",
    source_payment_id: "",
    expires_at: "",
  });
  const [creditForm, setCreditForm] = useState(creditFormInit());

  useEffect(() => {
    Promise.all([
      api.get("/finance/credits"),
      api.get("/learners").catch(() => ({ data: [] })),
      api.get("/finance/payments").catch(() => ({ data: [] })),
    ])
      .then(([credRes, lrnRes, pmtRes]) => {
        setCredits(Array.isArray(credRes.data) ? credRes.data : []);
        const lrnRows: any[] = Array.isArray(lrnRes.data) ? lrnRes.data : [];
        const lrnMap = new Map<string, string>();
        const mappedLearners = lrnRows.map((l) => {
          const label =
            `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() ||
            l.learner_id;
          lrnMap.set(l.learner_id, label);
          return { id: l.learner_id, label };
        });
        setLearners(mappedLearners);

        const pmtRows: any[] = Array.isArray(pmtRes.data) ? pmtRes.data : [];
        setPayments(
          pmtRows.map((p) => ({
            id: p.payment_id,
            label: `${p.payment_reference || p.payment_id} · KES ${formatMoney(p.amount)} · ${
              lrnMap.get(p.learner_id) || p.learner_name || "Learner"
            }`,
          })),
        );
      })
      .finally(() => setLoading(false));
  }, []);

  const learnerName = (id: string) => learners.find((l) => l.id === id)?.label || id || "—";
  const paymentLabel = (id: string) => payments.find((p) => p.id === id)?.label || id || "—";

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
        source_payment_id: creditForm.source_payment_id || undefined,
        expires_at: creditForm.expires_at || undefined,
      });
      toast(
        `Added KES ${formatMoney(amount)} credit to ${learnerName(creditForm.learner_id)}. It can be offset against future term invoices.`,
        {
          title: "Credit note issued",
          type: "success",
        },
      );
      setModalOpen(false);
      setCreditForm(creditFormInit());
      api.get("/finance/credits").then((r) => setCredits(Array.isArray(r.data) ? r.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create credit note.", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">Fee Credit Notes</h1>
            <p className="text-body">
              Track parent overpayments, sibling bursaries, or credit balances carried forward to upcoming terms.
            </p>
          </div>
          <Button variant="primary" onClick={() => setModalOpen(true)}>
            Create Credit Note
          </Button>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={6} />
        ) : (
          <DataTable
            data={credits}
            emptyMessage="No credit notes recorded yet."
            columns={[
              {
                key: "credit_reference",
                header: "Reference",
                render: (r) => <span className="font-mono text-xs">{r.credit_reference || "—"}</span>,
              },
              { key: "learner_id", header: "Learner", render: (r) => learnerName(r.learner_id) },
              {
                key: "amount",
                header: "Amount",
                render: (r) => (
                  <span className="tabular-nums font-medium">
                    {r.currency || "KES"} {formatMoney(r.amount)}
                  </span>
                ),
              },
              {
                key: "applied_amount",
                header: "Applied",
                render: (r) => `KES ${Number(r.applied_amount || 0).toFixed(2)}`,
              },
              {
                key: "remaining",
                header: "Unapplied",
                render: (r) => {
                  const remaining = Number(r.amount || 0) - Number(r.applied_amount || 0);
                  return (
                    <span className={remaining > 0 ? "font-medium text-kenyan-green" : "text-gray-500"}>
                      KES {remaining.toFixed(2)}
                    </span>
                  );
                },
              },
              { key: "status", header: "Status", render: (r) => r.status || "—" },
              { key: "reason", header: "Reason", render: (r) => r.reason || "—" },
              {
                key: "source_payment_id",
                header: "Source Payment",
                render: (r) => (r.source_payment_id ? paymentLabel(r.source_payment_id) : "—"),
              },
              {
                key: "expires_at",
                header: "Expires",
                render: (r) => (r.expires_at ? new Date(r.expires_at).toLocaleDateString() : "No expiry"),
              },
              {
                key: "created_at",
                header: "Created",
                render: (r) => (r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"),
              },
            ]}
          />
        )}

        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Issue Fee Credit Note" className="max-w-md">
          <form onSubmit={handleCreateCredit} className="space-y-4">
            <FormField
              label={
                <span className="inline-flex items-center gap-1">
                  Learner
                  <HelpTip text="Credit balance belongs to this learner's fee account." />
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

            <FormField label="Reason" required helper="Shown on the parent fee statement for clarity.">
              <Input
                required
                value={creditForm.reason}
                onChange={(e) => setCreditForm({ ...creditForm, reason: e.target.value })}
                placeholder="e.g. Term 1 overpayment carry-forward"
              />
            </FormField>

            <FormField label="Source Payment (optional)">
              <select
                className="input-field"
                value={creditForm.source_payment_id}
                onChange={(e) => setCreditForm({ ...creditForm, source_payment_id: e.target.value })}
              >
                <option value="">None (standalone credit)</option>
                {payments.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Expires On (optional)" helper="Leave blank if credit stays valid until used.">
              <Input
                type="date"
                value={creditForm.expires_at}
                onChange={(e) => setCreditForm({ ...creditForm, expires_at: e.target.value })}
              />
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={creating}>
                Create Credit Note
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
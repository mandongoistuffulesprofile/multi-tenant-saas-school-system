import { useState, useEffect } from "react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { formatMoney } from "../lib/money";

type Payment = {
  payment_id: string;
  payment_reference?: string;
  learner_id?: string;
  learner_name?: string;
  amount?: number;
  status?: string;
};

export default function FinanceRefundsPage() {
  const [refunds, setRefunds] = useState<any[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [learnerNames, setLearnerNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const { toast } = useToast();

  const refundFormInit = () => ({ payment_id: "", amount: "", reason: "" });
  const [refundForm, setRefundForm] = useState<{ payment_id: string; amount: string; reason: string }>(
    refundFormInit(),
  );

  useEffect(() => {
    Promise.all([
      api.get("/finance/refunds"),
      api.get("/finance/payments", { params: { limit: 500, offset: 0 } }).catch(() => ({ data: [] })),
      api.get("/learners").catch(() => ({ data: [] })),
    ])
      .then(([refRes, pmtRes, lrnRes]) => {
        setRefunds(Array.isArray(refRes.data) ? refRes.data : []);
        const pRows: any[] = Array.isArray(pmtRes.data) ? pmtRes.data : [];
        setPayments(pRows.filter((p) => String(p.status || "").toUpperCase() === "COMPLETED"));
        const lrnRows: any[] = Array.isArray(lrnRes.data) ? lrnRes.data : [];
        const map: Record<string, string> = {};
        lrnRows.forEach((l) => {
          map[l.learner_id] =
            `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() ||
            l.learner_id;
        });
        setLearnerNames(map);
      })
      .finally(() => setLoading(false));
  }, []);

  const paymentLabel = (id: string) => {
    const p = payments.find((pmt) => pmt.payment_id === id);
    if (!p) return id;
    const learner = (p.learner_id && learnerNames[p.learner_id]) || p.learner_name || "Learner";
    return `${p.payment_reference || p.payment_id} · KES ${formatMoney(p.amount)} · ${learner}`;
  };

  const selectedPayment = payments.find((p) => p.payment_id === refundForm.payment_id);

  const handleCreateRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(refundForm.amount);
    if (!refundForm.payment_id || !Number.isFinite(amount) || amount <= 0 || !refundForm.reason.trim()) {
      toast("Select the original payment, enter a KES amount above zero, and state the refund reason.", {
        type: "error",
      });
      return;
    }
    if (selectedPayment?.amount != null && amount > selectedPayment.amount) {
      toast(`Refund amount cannot exceed the original payment of KES ${formatMoney(selectedPayment.amount)}.`, {
        title: "Amount exceeds receipt",
        type: "error",
      });
      return;
    }
    setCreating(true);
    try {
      await api.post("/finance/refunds", {
        payment_id: refundForm.payment_id,
        amount,
        currency: "KES",
        reason: refundForm.reason.trim(),
        status: "PENDING",
      });
      toast(`Recorded refund request of KES ${formatMoney(amount)} for audit and approval.`, {
        title: "Refund created",
        type: "success",
      });
      setModalOpen(false);
      setRefundForm(refundFormInit());
      api.get("/finance/refunds").then((r) => setRefunds(Array.isArray(r.data) ? r.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create refund.", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">Fee Refunds</h1>
            <p className="text-body">
              Reverse duplicate M-Pesa/bank payments or refund leaver balances with a complete audit trail.
            </p>
          </div>
          <Button variant="primary" onClick={() => setModalOpen(true)}>
            Create Refund
          </Button>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={6} />
        ) : (
          <DataTable
            data={refunds}
            emptyMessage="No refunds recorded."
            columns={[
              {
                key: "refund_reference",
                header: "Reference",
                render: (r) => <span className="font-mono text-xs">{r.refund_reference || "—"}</span>,
              },
              {
                key: "payment_id",
                header: "Original Payment",
                render: (r) => (r.payment_id ? paymentLabel(r.payment_id) : "—"),
              },
              {
                key: "amount",
                header: "Amount",
                render: (r) => (
                  <span className="tabular-nums font-medium">
                    {r.currency || "KES"} {formatMoney(r.amount)}
                  </span>
                ),
              },
              { key: "reason", header: "Reason", render: (r) => r.reason || "—" },
              {
                key: "status",
                header: "Status",
                render: (r) => (
                  <Badge
                    variant={
                      r.status === "APPROVED" || r.status === "COMPLETED"
                        ? "success"
                        : r.status === "REJECTED"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {r.status || "PENDING"}
                  </Badge>
                ),
              },
              {
                key: "created_at",
                header: "Created",
                render: (r) => (r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"),
              },
            ]}
          />
        )}

        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Record Fee Refund" className="max-w-md">
          <form onSubmit={handleCreateRefund} className="space-y-4">
            <FormField
              label={
                <span className="inline-flex items-center gap-1">
                  Original Payment
                  <HelpTip text="Only completed payments can be refunded." />
                </span>
              }
              required
            >
              <select
                required
                className="input-field"
                value={refundForm.payment_id}
                onChange={(e) => setRefundForm({ ...refundForm, payment_id: e.target.value })}
              >
                <option value="">Select completed payment…</option>
                {payments.map((p) => (
                  <option key={p.payment_id} value={p.payment_id}>
                    {paymentLabel(p.payment_id)}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField
              label="Refund Amount (KES)"
              required
              helper={
                selectedPayment?.amount != null
                  ? `Maximum refundable: KES ${formatMoney(selectedPayment.amount)}`
                  : "Cannot exceed the original receipt amount."
              }
            >
              <Input
                type="number"
                min="0.01"
                step="0.01"
                required
                placeholder="e.g. 5000"
                value={refundForm.amount}
                onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })}
              />
            </FormField>

            <FormField label="Reason" required>
              <Input
                required
                value={refundForm.reason}
                onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
                placeholder="e.g. Duplicate M-Pesa payment or learner transfer"
              />
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={creating}>
                Submit Refund
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
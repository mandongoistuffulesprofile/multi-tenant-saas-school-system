import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Skeleton from "../components/atoms/Skeleton";
import { FormField } from "../components/molecules/FormField";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import Card from "../components/atoms/Card";
import { InstitutionalEmptyState } from "../components/ui/InstitutionalEmptyState";
import { formatMoney } from "../lib/money";
import { formatStatus } from "../lib/status";

type Learner = {
  learner_id: string;
  admission_number?: string;
  first_name?: string;
  last_name?: string;
};

export default function FinanceLearnerStatementPage() {
  const [searchParams] = useSearchParams();
  const [learners, setLearners] = useState<Learner[]>([]);
  const [selectedLearner, setSelectedLearner] = useState<string>(() => searchParams.get("learner") || "");
  const [statement, setStatement] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const loadStatement = useCallback(
    async (learnerId: string) => {
      setLoading(true);
      try {
        const res = await api.get(`/finance/learners/${learnerId}/statement`);
        setStatement(res.data);
      } catch (err: any) {
        toast(err.response?.data?.message || "Failed to load learner fee statement.", { type: "error" });
        setStatement(null);
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    api
      .get("/learners")
      .then((res) => {
        const rows: any[] = Array.isArray(res.data) ? res.data : [];
        const mapped = rows.map((l) => ({
          learner_id: l.learner_id,
          admission_number: l.admission_number,
          first_name: l.first_name,
          last_name: l.last_name,
        }));
        setLearners(mapped);
        const paramId = searchParams.get("learner");
        if (paramId) {
          setSelectedLearner(paramId);
          void loadStatement(paramId);
        }
      })
      .catch(() => {});
  }, [searchParams, loadStatement]);

  const learnerLabel = (l: Learner) =>
    `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() ||
    l.learner_id;

  const formatAmount = (amt: number | undefined | null) =>
    amt != null ? `KES ${formatMoney(amt)}` : "—";

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <h1 className="text-display">Learner Fee Statement</h1>
            <p className="text-body">
              View a learner's complete fee ledger—invoices, M-Pesa/bank payments, and bursary credits—and print a copy for parents.
            </p>
          </div>
          {statement && (
            <Button variant="secondary" onClick={() => window.print()}>
              Print Statement
            </Button>
          )}
        </div>

        <div className="max-w-md print:hidden">
          <FormField label="Select Learner" helper="Shows all term invoices, receipts, and balance due.">
            <select
              value={selectedLearner}
              onChange={(e) => {
                setSelectedLearner(e.target.value);
                if (e.target.value) void loadStatement(e.target.value);
                else setStatement(null);
              }}
              className="input-field"
            >
              <option value="">Choose a learner…</option>
              {learners.map((l) => (
                <option key={l.learner_id} value={l.learner_id}>
                  {learnerLabel(l)}
                </option>
              ))}
            </select>
          </FormField>
        </div>

        {!selectedLearner && !loading && (
          <div className="card">
            <InstitutionalEmptyState
              title="Select a learner"
              description="Choose a learner above to view or print their official fee statement."
            />
          </div>
        )}

        {loading && <Skeleton rows={8} columns={4} />}

        {statement && !loading && (
          <div className="space-y-6">
            <div className="card p-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <p className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Learner</p>
                  <p className="font-semibold text-lg text-slate-900 dark:text-slate-100 dark:text-slate-50 mt-0.5">{statement.learner_name}</p>
                  {statement.grade_label && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {statement.grade_label} {statement.stream_name || ""}
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Admission No.</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 mt-0.5">
                    {statement.admission_number || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Net Balance Due</p>
                  <p
                    className={`font-bold text-2xl tabular-nums mt-0.5 ${
                      Number(statement.total_outstanding || 0) > 0 ? "text-red-700 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300"
                    }`}
                  >
                    {formatAmount(statement.total_outstanding)}
                  </p>
                </div>
              </div>
            </div>

            <Card padded={false} className="print:border-slate-300 dark:border-slate-700 dark:border-slate-600 print:shadow-none">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
                <h2 className="text-heading">Invoices</h2>
              </div>
              {statement.invoices && statement.invoices.length > 0 ? (
                <DataTable
                  embedded
                  data={statement.invoices}
                  emptyMessage="No invoices"
                  columns={[
                    {
                      key: "invoice_number",
                      header: "Invoice No.",
                      render: (r) => <span className="font-mono text-xs">{r.invoice_number}</span>,
                    },
                    {
                      key: "status",
                      header: "Status",
                      render: (r) => (
                        <Badge variant={r.status === "PAID" ? "success" : "warning"}>{formatStatus(r.status, "invoice")}</Badge>
                      ),
                    },
                    {
                      key: "total_amount",
                      header: "Total",
                      render: (r) => <span className="tabular-nums">{formatAmount(r.total_amount)}</span>,
                    },
                    {
                      key: "amount_paid",
                      header: "Paid",
                      render: (r) => <span className="tabular-nums">{formatAmount(r.amount_paid)}</span>,
                    },
                    {
                      key: "amount_outstanding",
                      header: "Balance",
                      render: (r) => (
                        <span className="tabular-nums font-medium">{formatAmount(r.amount_outstanding)}</span>
                      ),
                    },
                    {
                      key: "due_date",
                      header: "Due date",
                      render: (r) => (r.due_date ? new Date(r.due_date).toLocaleDateString() : "—"),
                    },
                  ]}
                />
              ) : (
                <p className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400">No invoices billed for this learner yet.</p>
              )}
            </Card>

            <Card padded={false} className="print:border-slate-300 dark:border-slate-700 dark:border-slate-600 print:shadow-none">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
                <h2 className="text-heading">Payments received</h2>
              </div>
              {statement.payments && statement.payments.length > 0 ? (
                <DataTable
                  embedded
                  data={statement.payments}
                  emptyMessage="No payments"
                  columns={[
                    {
                      key: "payment_reference",
                      header: "Receipt / M-Pesa ref",
                      render: (r) => <span className="font-mono text-xs">{r.payment_reference}</span>,
                    },
                    { key: "source", header: "Method" },
                    {
                      key: "amount",
                      header: "Amount",
                      render: (r) => <span className="tabular-nums font-medium">{formatAmount(r.amount)}</span>,
                    },
                    {
                      key: "status",
                      header: "Status",
                      render: (r) => (
                        <Badge variant={r.status === "COMPLETED" ? "success" : "warning"}>{formatStatus(r.status, "payment")}</Badge>
                      ),
                    },
                    {
                      key: "received_at",
                      header: "Received",
                      render: (r) => (r.received_at ? new Date(r.received_at).toLocaleDateString() : "—"),
                    },
                  ]}
                />
              ) : (
                <p className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400">No payments recorded yet.</p>
              )}
            </Card>

            <Card padded={false} className="print:border-slate-300 dark:border-slate-700 dark:border-slate-600 print:shadow-none">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
                <h2 className="text-heading">Credit notes &amp; adjustments</h2>
              </div>
              {statement.adjustments && statement.adjustments.length > 0 ? (
                <DataTable
                  embedded
                  data={statement.adjustments}
                  emptyMessage="No adjustments"
                  columns={[
                    { key: "adjustment_type", header: "Type" },
                    {
                      key: "amount",
                      header: "Amount",
                      render: (r) => <span className="tabular-nums">{formatAmount(r.amount)}</span>,
                    },
                    { key: "reason", header: "Reason" },
                    {
                      key: "created_at",
                      header: "Date",
                      render: (r) => (r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"),
                    },
                  ]}
                />
              ) : (
                <p className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400">No waivers or adjustments recorded.</p>
              )}
            </Card>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
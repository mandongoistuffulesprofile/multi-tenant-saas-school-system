import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { useAuthStore } from "../lib/authStore";

type RefundMethod = {
  code: string;
  label: string;
  is_active: boolean;
  requires_reference: boolean;
  instructions?: string;
};

const DEFAULT_METHODS: RefundMethod[] = [
  { code: "CASH", label: "Cash", is_active: true, requires_reference: false },
  { code: "BANK", label: "Bank transfer", is_active: true, requires_reference: false },
  { code: "CHEQUE", label: "Cheque", is_active: true, requires_reference: false },
  { code: "MPESA", label: "M-Pesa", is_active: true, requires_reference: false },
];

const REASON_OPTIONS = [
  "Overpayment / duplicate payment",
  "Learner left school or transferred",
  "Bursary or sponsor refund",
  "Billing error",
  "Withdrawal of consent",
  "Other",
];

const STATUS_TABS: { key: string; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "PENDING", label: "Awaiting approval" },
  { key: "APPROVED", label: "Approved to pay" },
  { key: "COMPLETED", label: "Paid" },
  { key: "REJECTED", label: "Rejected" },
];

function statusVariant(status: string): "default" | "success" | "info" | "warning" | "danger" {
  switch (String(status || "").toUpperCase()) {
    case "COMPLETED":
      return "success";
    case "APPROVED":
      return "info";
    case "REJECTED":
      return "danger";
    case "PENDING":
      return "warning";
    default:
      return "default";
  }
}

function statusLabel(status: string): string {
  switch (String(status || "").toUpperCase()) {
    case "COMPLETED":
      return "Paid";
    case "APPROVED":
      return "Approved — ready to pay";
    case "REJECTED":
      return "Rejected";
    case "PENDING":
      return "Awaiting approval";
    default:
      return status || "—";
  }
}

export default function FinanceRefundsPage() {
  const [refunds, setRefunds] = useState<any[]>([]);
  const [credits, setCredits] = useState<any[]>([]);
  const [learnerNames, setLearnerNames] = useState<Record<string, string>>({});
  const [methods, setMethods] = useState<RefundMethod[]>(DEFAULT_METHODS);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState("ALL");
  const [requestOpen, setRequestOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actionTarget, setActionTarget] = useState<any | null>(null);
  const [actionKind, setActionKind] = useState<"APPROVE" | "REJECT" | "PROCESS" | null>(null);
  const [actionText, setActionText] = useState("");
  const [acting, setActing] = useState(false);
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const roles = useAuthStore((s) => s.roles);
  const userId = useAuthStore((s) => s.userId);
  const isApprover = roles.some((r) => ["SCHOOL_ADMIN", "HEAD", "DEPUTY"].includes(String(r).toUpperCase()));
  const canManage = roles.some((r) => ["SCHOOL_ADMIN", "HEAD", "DEPUTY", "BURSAR"].includes(String(r).toUpperCase()));

  const requestInit = () => ({
    credit_id: "",
    amount: "",
    method: "CASH",
    destination: "",
    reason_type: REASON_OPTIONS[0],
    details: "",
  });
  const [form, setForm] = useState(requestInit());

  const loadAll = useCallback(() => {
    setLoadFailed(false);
    return Promise.all([
      api.get("/finance/refunds"),
      api.get("/finance/credits"),
      api.get("/learners").catch(() => ({ data: [] })),
      api.get("/finance/payment-methods").catch(() => ({ data: [] })),
    ])
      .then(([refRes, credRes, lrnRes, methodRes]) => {
        setRefunds(Array.isArray(refRes.data) ? refRes.data : []);
        setCredits(Array.isArray(credRes.data) ? credRes.data : []);
        const lrnRows: any[] = Array.isArray(lrnRes.data) ? lrnRes.data : [];
        const map: Record<string, string> = {};
        lrnRows.forEach((l) => {
          map[l.learner_id] =
            `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() ||
            l.learner_id;
        });
        setLearnerNames(map);
        const mRows: any[] = Array.isArray(methodRes.data) ? methodRes.data : [];
        const usable = mRows.filter((m) => m.is_active && String(m.code).toUpperCase() !== "CREDIT");
        setMethods(usable.length > 0 ? usable : DEFAULT_METHODS);
      })
      .catch(() => {
        setLoadFailed(true);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const refundableCredits = credits.filter(
    (c) =>
      Number(c.refundable_amount || 0) > 0 &&
      !["VOID", "REFUNDED", "APPLIED"].includes(String(c.status || "").toUpperCase()),
  );

  // A link from the Credits page opens the request dialog with that credit.
  useEffect(() => {
    const creditId = searchParams.get("credit_id");
    if (!creditId || loading) return;
    const credit = refundableCredits.find((c) => c.credit_id === creditId);
    if (credit) {
      setForm({
        ...requestInit(),
        credit_id: credit.credit_id,
        amount: Number(credit.refundable_amount || 0).toFixed(2),
      });
      setRequestOpen(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("credit_id");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, searchParams, setSearchParams]);

  const learnerName = (id?: string) => (id && learnerNames[id]) || id || "—";
  const creditLabel = (c: any) => {
    const reason = c.reason === "UNAPPLIED_RECEIPT" ? "Overpayment held as credit" : c.reason || "Fee credit";
    return `${learnerName(c.learner_id)} · ${reason} · KES ${formatMoney(c.refundable_amount || 0)} available`;
  };
  const selectedCredit = refundableCredits.find((c) => c.credit_id === form.credit_id);
  const lessonMethodNeedsDestination = form.method !== "CASH";
  const destinationPlaceholder =
    form.method === "MPESA"
      ? "M-Pesa phone number (e.g. 0712 345 678)"
      : form.method === "BANK"
        ? "Bank name, account number or transfer reference"
        : form.method === "CHEQUE"
          ? "Cheque number and payee name"
          : "Received by (optional)";

  const openRequest = (credit?: any) => {
    if (credit) {
      setForm({
        ...requestInit(),
        credit_id: credit.credit_id,
        amount: Number(credit.refundable_amount || 0).toFixed(2),
      });
    } else {
      setForm(requestInit());
    }
    setRequestOpen(true);
  };

  const handleCreateRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(form.amount);
    const available = Number(selectedCredit?.refundable_amount || 0);
    if (!form.credit_id || !Number.isFinite(amount) || amount <= 0) {
      toast("Select a credit and enter a refund amount above zero.", { type: "error" });
      return;
    }
    if (amount > available) {
      toast(`Maximum refundable from this credit is KES ${formatMoney(available)}.`, { type: "error" });
      return;
    }
    if (lessonMethodNeedsDestination && !form.destination.trim()) {
      toast("Enter the payout destination or reference for this refund method.", { type: "error" });
      return;
    }
    if (form.reason_type === "Other" && !form.details.trim()) {
      toast("Describe the reason for the refund.", { type: "error" });
      return;
    }
    const reason = form.details.trim()
      ? `${form.reason_type} — ${form.details.trim()}`
      : form.reason_type;
    setCreating(true);
    try {
      await api.post("/finance/refunds", {
        credit_id: form.credit_id,
        amount,
        currency: "KES",
        method: form.method,
        destination: form.destination.trim(),
        reason,
      });
      toast("Refund request saved. It now waits for administrator approval.", {
        title: "Refund requested",
        type: "success",
      });
      setRequestOpen(false);
      setForm(requestInit());
      setFilter("ALL");
      await loadAll();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create refund request.", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  const openAction = (kind: "APPROVE" | "REJECT" | "PROCESS", refund: any) => {
    setActionKind(kind);
    setActionTarget(refund);
    setActionText("");
  };

  const submitAction = async () => {
    if (!actionTarget || !actionKind) return;
    const text = actionText.trim();
    if (actionKind === "REJECT" && text.length < 3) {
      toast("State why the refund is rejected.", { type: "error" });
      return;
    }
    if (actionKind === "PROCESS" && !text) {
      toast("Enter the payout reference (voucher, M-Pesa code, cheque or bank reference).", { type: "error" });
      return;
    }
    setActing(true);
    try {
      if (actionKind === "APPROVE") {
        await api.post(`/finance/refunds/${actionTarget.refund_id}/approve`, { note: text });
        toast("Refund approved. Finance can now pay it out.", { type: "success" });
      } else if (actionKind === "REJECT") {
        await api.post(`/finance/refunds/${actionTarget.refund_id}/reject`, { reason: text });
        toast("Refund rejected. The credit is available to the learner again.", { type: "success" });
      } else {
        await api.post(`/finance/refunds/${actionTarget.refund_id}/process`, { reference: text });
        toast("Refund marked as paid. The credit and ledger are updated.", { type: "success" });
      }
      setActionTarget(null);
      setActionKind(null);
      setActionText("");
      await loadAll();
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not update this refund.", { type: "error" });
    } finally {
      setActing(false);
    }
  };

  const counts = STATUS_TABS.reduce<Record<string, number>>((acc, tab) => {
    acc[tab.key] =
      tab.key === "ALL" ? refunds.length : refunds.filter((r) => String(r.status || "").toUpperCase() === tab.key).length;
    return acc;
  }, {});
  const filtered = refunds.filter(
    (r) => filter === "ALL" || String(r.status || "").toUpperCase() === filter,
  );
  const pendingAmount = refunds
    .filter((r) => r.status === "PENDING")
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const approvedAmount = refunds
    .filter((r) => r.status === "APPROVED")
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const paidAmount = refunds
    .filter((r) => r.status === "COMPLETED")
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);

  const actionTitle =
    actionKind === "APPROVE"
      ? "Approve refund"
      : actionKind === "REJECT"
        ? "Reject refund"
        : "Mark refund as paid";

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-display">Fee Refunds</h1>
            <p className="text-body">
              Refund money held as a learner credit. One staff member requests the refund, a school
              administrator approves it, then finance pays it out and records the payout reference.
            </p>
          </div>
          <Button variant="primary" onClick={() => openRequest()} disabled={refundableCredits.length === 0}>
            Request Refund
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40/60 p-4">
            <p className="text-xs uppercase tracking-wide text-amber-800 dark:text-amber-300">Awaiting approval</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-amber-900 dark:text-amber-300">{formatKESLocal(pendingAmount)}</p>
            <p className="text-xs text-amber-800 dark:text-amber-300/80">{counts.PENDING || 0} request(s)</p>
          </div>
          <div className="rounded-lg border border-brand-200 bg-brand-50/60 p-4">
            <p className="text-xs uppercase tracking-wide text-brand-800">Approved, ready to pay</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-brand-900">{formatKESLocal(approvedAmount)}</p>
            <p className="text-xs text-brand-800/80">{counts.APPROVED || 0} request(s)</p>
          </div>
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40/60 p-4">
            <p className="text-xs uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Paid refunds</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-900 dark:text-emerald-300">{formatKESLocal(paidAmount)}</p>
            <p className="text-xs text-emerald-800 dark:text-emerald-300/80">{counts.COMPLETED || 0} completed</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Refund status filter">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={filter === tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-3 py-1.5 text-xs rounded-md border transition-colors ${
                filter === tab.key
                  ? "bg-gray-900 dark:bg-slate-950 text-white border-gray-900"
                  : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:bg-slate-900"
              }`}
            >
              {tab.label} ({counts[tab.key] || 0})
            </button>
          ))}
        </div>

        {loading ? (
          <Skeleton rows={5} columns={6} />
        ) : loadFailed ? (
          <ViewState state="error" onRetry={() => { setLoading(true); loadAll(); }} />
        ) : (
          <DataTable
            data={filtered}
            emptyMessage={
              filter === "ALL"
                ? "No refunds requested yet. Refunds start from a learner credit with available money."
                : "No refunds with this status."
            }
            columns={[
              {
                key: "refund_reference",
                header: "Reference",
                render: (r) => (
                  <div>
                    <div className="font-mono text-xs">{r.refund_reference || r.refund_id?.slice(0, 8) || "—"}</div>
                    {r.created_at && (
                      <div className="text-[11px] text-gray-500 dark:text-slate-400">
                        {new Date(r.created_at).toLocaleDateString()}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: "learner_id",
                header: "Learner",
                render: (r) => learnerName(r.learner_id),
              },
              {
                key: "reason",
                header: "Reason",
                render: (r) => (
                  <div className="max-w-[220px]">
                    <div className="text-sm">{r.reason || "—"}</div>
                    {r.notes && <div className="text-[11px] text-gray-500 dark:text-slate-400">{r.notes}</div>}
                  </div>
                ),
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
              {
                key: "method",
                header: "Payout",
                render: (r) => (
                  <div>
                    <div className="text-sm">{methodLabel(methods, r.method)}</div>
                    {r.destination && <div className="text-[11px] text-gray-500 dark:text-slate-400 break-words max-w-[180px]">{r.destination}</div>}
                    {r.processed_reference && (
                      <div className="text-[11px] font-mono text-gray-500 dark:text-slate-400">Ref: {r.processed_reference}</div>
                    )}
                  </div>
                ),
              },
              {
                key: "status",
                header: "Status",
                render: (r) => (
                  <div className="space-y-1">
                    <Badge variant={statusVariant(r.status)}>{statusLabel(r.status)}</Badge>
                    {r.rejection_reason && (
                      <div className="text-[11px] text-danger max-w-[180px]">{r.rejection_reason}</div>
                    )}
                    {r.approval_note && (
                      <div className="text-[11px] text-gray-500 dark:text-slate-400 max-w-[180px]">Note: {r.approval_note}</div>
                    )}
                  </div>
                ),
              },
              {
                key: "actions",
                header: "",
                sortable: false,
                render: (r) => {
                  const status = String(r.status || "").toUpperCase();
                  const ownRequest = Boolean(userId && r.created_by && userId === r.created_by);
                  if (status === "PENDING" && isApprover) {
                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="text-xs font-medium text-brand-800 hover:underline disabled:opacity-40 disabled:no-underline"
                          disabled={ownRequest}
                          title={ownRequest ? "Another administrator must approve your own request" : undefined}
                          onClick={() => openAction("APPROVE", r)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="text-xs font-medium text-danger hover:underline"
                          onClick={() => openAction("REJECT", r)}
                        >
                          Reject
                        </button>
                        {ownRequest && <span className="text-[11px] text-gray-500 dark:text-slate-400">Own request</span>}
                      </div>
                    );
                  }
                  if (status === "PENDING") {
                    return <span className="text-xs text-gray-500 dark:text-slate-400">Admin approval needed</span>;
                  }
                  if (status === "APPROVED") {
                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        {canManage && (
                          <button
                            type="button"
                            className="text-xs font-medium text-brand-800 hover:underline"
                            onClick={() => openAction("PROCESS", r)}
                          >
                            Mark paid
                          </button>
                        )}
                        {isApprover && (
                          <button
                            type="button"
                            className="text-xs font-medium text-danger hover:underline"
                            onClick={() => openAction("REJECT", r)}
                          >
                            Reject
                          </button>
                        )}
                      </div>
                    );
                  }
                  if (status === "COMPLETED") {
                    return (
                      <span className="text-[11px] text-gray-500 dark:text-slate-400">
                        {r.processed_at ? new Date(r.processed_at).toLocaleDateString() : "Paid"}
                      </span>
                    );
                  }
                  return <span className="text-xs text-gray-400 dark:text-slate-400">—</span>;
                },
              },
            ]}
          />
        )}

        {/* Request refund: starts from a credit, not from a raw payment. */}
        <Dialog open={requestOpen} onClose={() => setRequestOpen(false)} title="Request fee refund" className="max-w-lg">
          <form onSubmit={handleCreateRefund} className="space-y-4">
            {refundableCredits.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                There is no learner credit with money available to refund. Overpayments appear here as
                credits automatically after a payment is recorded.
              </p>
            ) : (
              <>
                <FormField
                  label={
                    <span className="inline-flex items-center gap-1">
                      Credit to refund
                      <HelpTip text="Only unapplied credit can be refunded. Money already spent on fee lines is not available." />
                    </span>
                  }
                  required
                >
                  <select
                    required
                    className="input-field"
                    value={form.credit_id}
                    onChange={(e) => {
                      const credit = refundableCredits.find((c) => c.credit_id === e.target.value);
                      setForm({
                        ...form,
                        credit_id: e.target.value,
                        amount: credit ? Number(credit.refundable_amount || 0).toFixed(2) : "",
                      });
                    }}
                  >
                    <option value="">Select learner credit…</option>
                    {refundableCredits.map((c) => (
                      <option key={c.credit_id} value={c.credit_id}>
                        {creditLabel(c)}
                      </option>
                    ))}
                  </select>
                </FormField>

                {selectedCredit && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 space-y-0.5">
                    <div>
                      Credit amount: <span className="tabular-nums">KES {formatMoney(selectedCredit.amount)}</span>
                    </div>
                    <div>
                      Used on fees: <span className="tabular-nums">KES {formatMoney(selectedCredit.applied_amount || 0)}</span>
                      {" · "}
                      Already refunded: <span className="tabular-nums">KES {formatMoney(selectedCredit.refunded_amount || 0)}</span>
                    </div>
                    <div className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                      Available to refund: KES {formatMoney(selectedCredit.refundable_amount || 0)}
                    </div>
                  </div>
                )}

                <FormField
                  label="Refund Amount (KES)"
                  required
                  helper={
                    selectedCredit
                      ? `Maximum refundable: KES ${formatMoney(selectedCredit.refundable_amount || 0)}`
                      : "Select a credit first."
                  }
                >
                  <Input
                    type="number"
                    min="0.01"
                    max={selectedCredit ? Number(selectedCredit.refundable_amount || 0) : undefined}
                    step="0.01"
                    required
                    placeholder="e.g. 5000"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  />
                </FormField>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="Refund method" required>
                    <select
                      required
                      className="input-field"
                      value={form.method}
                      onChange={(e) => setForm({ ...form, method: e.target.value })}
                    >
                      {methods.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Payout destination / payee" required={lessonMethodNeedsDestination}>
                    <Input
                      required={lessonMethodNeedsDestination}
                      value={form.destination}
                      onChange={(e) => setForm({ ...form, destination: e.target.value })}
                      placeholder={destinationPlaceholder}
                    />
                  </FormField>
                </div>

                <FormField label="Reason for refund" required>
                  <select
                    className="input-field"
                    value={form.reason_type}
                    onChange={(e) => setForm({ ...form, reason_type: e.target.value })}
                  >
                    {REASON_OPTIONS.map((reason) => (
                      <option key={reason} value={reason}>
                        {reason}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField
                  label="Details"
                  required={form.reason_type === "Other"}
                  helper="Shown on the approval request and kept in the audit trail."
                >
                  <textarea
                    rows={2}
                    className="input-field"
                    required={form.reason_type === "Other"}
                    value={form.details}
                    onChange={(e) => setForm({ ...form, details: e.target.value })}
                    placeholder="e.g. Parent paid Term 1 fees twice by M-Pesa on 12 Jan"
                  />
                </FormField>

                <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  After you submit: an administrator approves or rejects the request. Once approved, finance
                  pays the parent and marks it paid with the payout reference.
                </div>
              </>
            )}
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 pt-4 pb-1">
              <Button variant="secondary" type="button" onClick={() => setRequestOpen(false)}>
                Cancel
              </Button>
              {refundableCredits.length > 0 && (
                <Button type="submit" variant="primary" loading={creating}>
                  Submit for approval
                </Button>
              )}
            </div>
          </form>
        </Dialog>

        <Dialog
          open={actionTarget !== null && actionKind !== null}
          onClose={() => { setActionTarget(null); setActionKind(null); }}
          title={actionTitle}
          className="max-w-md"
        >
          {actionTarget && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 text-sm space-y-1">
                <div className="font-medium">
                  {actionTarget.refund_reference || actionTarget.refund_id} · {learnerName(actionTarget.learner_id)}
                </div>
                <div className="tabular-nums">KES {formatMoney(actionTarget.amount)} via {methodLabel(methods, actionTarget.method)}</div>
                <div className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{actionTarget.reason}</div>
              </div>

              {actionKind === "PROCESS" && (
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  Confirm that the money has been paid out. This reduces the learner's credit, posts the
                  ledger entry and closes the refund.
                </p>
              )}
              {actionKind === "APPROVE" && (
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  Approving does not pay the money. Finance will pay it out from the approved queue.
                </p>
              )}
              {actionKind === "REJECT" && (
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  Rejecting releases the reserved credit back to the learner so it can be used for fees or
                  requested again.
                </p>
              )}

              <FormField
                label={
                  actionKind === "APPROVE"
                    ? "Approval note (optional)"
                    : actionKind === "REJECT"
                      ? "Reason for rejection"
                      : "Payout reference"
                }
                required={actionKind !== "APPROVE"}
              >
                <Input
                  required={actionKind !== "APPROVE"}
                  value={actionText}
                  onChange={(e) => setActionText(e.target.value)}
                  placeholder={
                    actionKind === "APPROVE"
                      ? "e.g. Checked against duplicate M-Pesa receipt"
                      : actionKind === "REJECT"
                        ? "e.g. Parent asked to keep the money as credit"
                        : "e.g. M-Pesa code, cheque no., bank ref or cash voucher"
                  }
                />
              </FormField>

              <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-4">
                <Button variant="secondary" type="button" onClick={() => { setActionTarget(null); setActionKind(null); }}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  loading={acting}
                  onClick={submitAction}
                >
                  {actionKind === "APPROVE" ? "Approve refund" : actionKind === "REJECT" ? "Reject refund" : "Mark as paid"}
                </Button>
              </div>
            </div>
          )}
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}

function methodLabel(methods: RefundMethod[], code?: string) {
  if (!code) return "—";
  return methods.find((m) => m.code === code)?.label || code;
}

function formatKESLocal(value: number) {
  return `KES ${formatMoney(value)}`;
}

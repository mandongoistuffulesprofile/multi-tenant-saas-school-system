import { useState, useEffect } from "react";
import { api } from "../lib/api";
import { normalizeKenyanPhone } from "../utils/phone";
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

type STKRequest = {
  stk_id: string;
  phone_number: string;
  amount: number;
  currency: string;
  account_reference?: string;
  transaction_desc?: string;
  status: string;
  checkout_request_id?: string;
  created_at: string;
};

type PaymentChannel = {
  channel_id: string;
  name?: string;
  label?: string;
  shortcode_or_account?: string;
  channel_type?: string;
};

export default function FinanceSTKPage() {
  const [stkRequests, setStkRequests] = useState<STKRequest[]>([]);
  const [channels, setChannels] = useState<PaymentChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const { toast } = useToast();

  const stkFormInit = () => ({
    channel_id: channels[0]?.channel_id || "",
    phone_number: "",
    amount: "",
    account_reference: "",
    transaction_desc: "",
  });
  const [stkForm, setStkForm] = useState<{
    channel_id: string;
    phone_number: string;
    amount: string;
    account_reference: string;
    transaction_desc: string;
  }>({
    channel_id: "",
    phone_number: "",
    amount: "",
    account_reference: "",
    transaction_desc: "",
  });

  useEffect(() => {
    api
      .get("/finance/mpesa/stk-requests")
      .then((res) => {
        setStkRequests(Array.isArray(res.data) ? res.data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
    api
      .get("/finance/mpesa/channels")
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        setChannels(list);
      })
      .catch(() => {});
  }, []);

  const openModal = () => {
    setStkForm({
      channel_id: channels[0]?.channel_id || "",
      phone_number: "",
      amount: "",
      account_reference: "",
      transaction_desc: "",
    });
    setModalOpen(true);
  };

  const handleCreateSTK = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(stkForm.amount);
    if (!stkForm.channel_id || !stkForm.phone_number.trim() || !Number.isFinite(amount) || amount <= 0) {
      toast("Select a Paybill/Till channel, enter a valid phone number, and enter an amount above KES 0.", {
        type: "error",
      });
      return;
    }

    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeKenyanPhone(stkForm.phone_number.trim());
    } catch (err: any) {
      toast(err?.message || "Enter a valid Kenyan mobile number such as 0712 345 678.", {
        title: "Invalid phone number",
        type: "error",
      });
      return;
    }

    setCreating(true);
    try {
      await api.post("/finance/mpesa/stk-requests", {
        channel_id: stkForm.channel_id,
        phone_number: normalizedPhone,
        amount,
        currency: "KES",
        account_reference: stkForm.account_reference.trim() || undefined,
        transaction_desc: stkForm.transaction_desc.trim() || undefined,
      });
      toast(
        `Sent M-Pesa PIN prompt for KES ${amount.toLocaleString()} to ${normalizedPhone}. Ask the parent to approve on their phone.`,
        {
          title: "STK push sent",
          type: "success",
        },
      );
      setModalOpen(false);
      setStkForm(stkFormInit());
      api.get("/finance/mpesa/stk-requests").then((r) => setStkRequests(Array.isArray(r.data) ? r.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to initiate STK push.", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  const checkStatus = async (stkId: string) => {
    setChecking(stkId);
    try {
      const res = await api.get(`/finance/mpesa/stk-requests/${stkId}`);
      toast(`Latest Safaricom Daraja status: ${res.data?.status || "Unknown"}.`, {
        title: "Status refreshed",
        type: "info",
      });
      api.get("/finance/mpesa/stk-requests").then((r) => setStkRequests(Array.isArray(r.data) ? r.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to check status.", { type: "error" });
    } finally {
      setChecking(null);
    }
  };

  const statusBadge = (status: string) => {
    const variant =
      status === "COMPLETED"
        ? "success"
        : status === "SENT"
          ? "info"
          : status === "PENDING"
            ? "warning"
            : status === "FAILED"
              ? "danger"
              : "default";
    return <Badge variant={variant}>{status}</Badge>;
  };

  const channelDisplay = (c: PaymentChannel) => {
    const name = c.label || c.name || "M-Pesa Channel";
    return c.shortcode_or_account ? `${name} (${c.shortcode_or_account})` : name;
  };

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">M-Pesa STK Push</h1>
            <p className="text-body">
              Send an instant M-Pesa PIN prompt directly to a parent's phone at the bursar desk or during parent visits.
            </p>
          </div>
          <Button variant="primary" onClick={openModal}>
            Initiate STK Push
          </Button>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={6} />
        ) : (
          <DataTable
            data={stkRequests}
            emptyMessage="No STK push requests sent yet."
            columns={[
              {
                key: "stk_id",
                header: "STK ID",
                render: (r) => <span className="font-mono text-xs">{r.stk_id.slice(0, 8)}…</span>,
              },
              { key: "phone_number", header: "Parent Phone" },
              {
                key: "amount",
                header: "Amount",
                render: (r) => (
                  <span className="tabular-nums font-medium">
                    {r.currency || "KES"} {formatMoney(r.amount)}
                  </span>
                ),
              },
              { key: "account_reference", header: "Account Ref", render: (r) => r.account_reference || "—" },
              { key: "status", header: "Status", render: (r) => statusBadge(r.status) },
              {
                key: "checkout_request_id",
                header: "Checkout ID",
                render: (r) => <span className="font-mono text-xs">{r.checkout_request_id || "—"}</span>,
              },
              {
                key: "created_at",
                header: "Sent At",
                render: (r) => (r.created_at ? new Date(r.created_at).toLocaleString() : "—"),
              },
              {
                key: "actions",
                header: "Actions",
                render: (r) => (
                  <button
                    type="button"
                    className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline disabled:opacity-50"
                    onClick={() => checkStatus(r.stk_id)}
                    disabled={checking === r.stk_id}
                  >
                    {checking === r.stk_id ? "Checking…" : "Check Status"}
                  </button>
                ),
              },
            ]}
          />
        )}

        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Send M-Pesa STK Prompt" className="max-w-md">
          <form onSubmit={handleCreateSTK} className="space-y-4">
            <FormField
              label={
                <span className="inline-flex items-center gap-1">
                  Paybill / Till Channel
                  <HelpTip text="M-Pesa Paybill or Buy Goods channel configured under Integrations." />
                </span>
              }
              required
            >
              <select
                required
                className="input-field"
                value={stkForm.channel_id}
                onChange={(e) => setStkForm({ ...stkForm, channel_id: e.target.value })}
              >
                <option value="">Select channel…</option>
                {channels.map((c) => (
                  <option key={c.channel_id} value={c.channel_id}>
                    {channelDisplay(c)}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField
              label="Parent M-Pesa Phone"
              required
              helper="Enter in standard format like 0712 345 678, 0112 345 678, or +254712345678."
            >
              <Input
                type="tel"
                required
                value={stkForm.phone_number}
                onChange={(e) => setStkForm({ ...stkForm, phone_number: e.target.value })}
                placeholder="0712 345 678"
              />
            </FormField>

            <FormField label="Amount (KES)" required>
              <Input
                type="number"
                min="1"
                step="0.01"
                required
                placeholder="e.g. 5000"
                value={stkForm.amount}
                onChange={(e) => setStkForm({ ...stkForm, amount: e.target.value })}
              />
            </FormField>

            <FormField
              label="Account Reference (Admission / Invoice No.)"
              helper="Shown on the parent's M-Pesa PIN popup so the receipt reconciles automatically (max 12 chars)."
            >
              <Input
                value={stkForm.account_reference}
                onChange={(e) => setStkForm({ ...stkForm, account_reference: e.target.value })}
                placeholder="e.g. ADM-2026-001"
                maxLength={12}
              />
            </FormField>

            <FormField label="Description (optional)">
              <Input
                value={stkForm.transaction_desc}
                onChange={(e) => setStkForm({ ...stkForm, transaction_desc: e.target.value })}
                placeholder="e.g. Term 1 Fees"
                maxLength={13}
              />
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={creating}>
                Send PIN Prompt
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
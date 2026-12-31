import { api } from "../../lib/api";
import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import Input from "../../components/atoms/Input";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { useToast } from "../../components/toast/ToastProvider";
import { formatStatus } from "../../lib/status";
import { normalizeKenyanPhone } from "../../utils/phone";
import { formatKES } from "../../utils/currency";
import { compareMoney, formatMoney, isPositiveMoney, parseMoney, sumMoney, type Money } from "../../lib/money";
import { CheckCircle2, Clock } from "lucide-react";

interface Invoice {
  invoice_id: string;
  invoice_number: string;
  status: string;
  total_amount: number;
  amount_outstanding: number;
  due_date?: string | null;
}

export default function ParentFeesPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "empty" | "error">("loading");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [paidInvoiceId, setPaidInvoiceId] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [processing, setProcessing] = useState(false);
  const [lastStatus, setLastStatus] = useState<"idle" | "pending" | "confirmed" | "failed" | "rejected" | null>(null);
  const [pollSecondsRemaining, setPollSecondsRemaining] = useState(0);
  const pollAlive = useRef(false);

  useEffect(() => {
    return () => {
      pollAlive.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    // Persona-scoped server-side: parents receive invoices for their children.
    api
      .get("/finance/parent/invoices")
      .then((r) => {
        if (!alive) return;
        const list: Invoice[] = Array.isArray(r.data) ? r.data : [];
        setInvoices(list);
        const debtor = list.find((i) => Number(i.amount_outstanding) > 0);
        setPaidInvoiceId(debtor?.invoice_id || "");
        setState(list.length ? "content" : "empty");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, []);

  const outstandingFor = (invoiceId: string): Money =>
    parseMoney(invoices.find((i) => i.invoice_id === invoiceId)?.amount_outstanding ?? 0);
  const totalOutstanding = sumMoney(invoices.map((i) => i.amount_outstanding));

  // Poll the persona-scoped STK status endpoint until the request leaves
  // PENDING (confirmed by the Safaricom callback) or attempts run out.
  // 22 ticks × 2s ≈ 44s — Safaricom STK prompts routinely take 15–30s for a
  // parent to unlock their phone and enter their PIN. The poll is cancelled
  // on unmount and on a new payment so no interval writes to an unmounted
  // component.
  const pollStkStatus = (stkID: string) => {
    const maxAttempts = 22;
    const TICK_MS = 2000;
    let attempt = 0;
    pollAlive.current = true;
    setPollSecondsRemaining(maxAttempts * 2);

    const tick = async () => {
      if (!pollAlive.current) return;
      attempt += 1;
      setPollSecondsRemaining((prev) => Math.max(0, prev - 2));

      try {
        const r = await api.get(`/finance/parent/mpesa/stk-requests/${stkID}`);
        const status = String(r.data?.status || "").toUpperCase();
        if (status && status !== "PENDING") {
          pollAlive.current = false;
          setPollSecondsRemaining(0);
          if (status === "FAILED" || status === "REJECTED") {
            setLastStatus("failed");
            toast(t("parent.fees.stk_confirm_failed"), { type: "error" });
          } else {
            setLastStatus("confirmed");
            toast(t("parent.fees.stk_received"), { type: "success" });
          }
          return;
        }
      } catch {
        // transient poll errors keep polling until attempts exhausted
      }

      if (attempt >= maxAttempts) {
        pollAlive.current = false;
        setPollSecondsRemaining(0);
        return; // stay pending; receipt arrives async via the callback
      }
      window.setTimeout(tick, TICK_MS);
    };

    window.setTimeout(tick, TICK_MS);
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeKenyanPhone(phone);
    } catch {
      toast(t("parent.fees.invalid_phone"), { type: "error" });
      return;
    }
    if (!paidInvoiceId) {
      toast(t("parent.fees.select_invoice"), { type: "error" });
      return;
    }
    const outstanding = outstandingFor(paidInvoiceId);
    if (isPositiveMoney(amount) && compareMoney(amount, outstanding) > 0) {
      toast(t("parent.fees.exceeds_balance", { amount: formatKES(outstanding) }), { type: "error" });
      return;
    }
    setProcessing(true);
    setLastStatus("pending");
    setPollSecondsRemaining(0);
    try {
      const r = await api.post("/finance/parent/mpesa/stk-requests", {
        invoice_id: paidInvoiceId,
        phone_number: normalizedPhone,
        amount: isPositiveMoney(amount) ? amount : undefined,
      });
      const stkID = r.data?.stk_id;
      toast(t("parent.fees.stk_started"), { type: "success" });
      if (stkID) pollStkStatus(stkID);
    } catch (err: any) {
      const code = err.response?.data?.code;
      setLastStatus(code === "MPESA_NOT_CONFIGURED" ? "rejected" : "failed");
      toast(err.response?.data?.message || t("parent.fees.could_not_start"), { type: "error" });
    } finally {
      setProcessing(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" message={t("parent.fees.error_load")} />;

  return (
    <div className="p-4 space-y-4">
      <h1 className="text-display font-display">{t("parent.fees_pay")}</h1>
      <Card className="p-4">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-heading">{t("parent.total_outstanding")}</h2>
            <div className="text-3xl font-bold tabular-nums text-brand-800">{formatKES(totalOutstanding)}</div>
          </div>
        </div>
        <DataTable
          data={invoices}
          columns={[
            { key: "invoice_number", header: t("invoice_number") },
            { key: "status", header: t("status"), render: (row: any) => <Badge variant="default">{formatStatus(row.status, "invoice")}</Badge> },
            { key: "total_amount", header: t("total_amount"), render: (row: any) => formatKES(row.total_amount) },
            { key: "amount_outstanding", header: t("amount_outstanding"), render: (row: any) => formatKES(row.amount_outstanding) },
            { key: "due_date", header: t("due_date") },
          ]}
          emptyMessage={t("parent.fees.no_invoices")}
          keyField="invoice_id"
        />
      </Card>

      <Card className="p-4">
        <h3 className="text-heading mb-3">{t("parent.pay_now")}</h3>
        <form onSubmit={handlePay} className="space-y-4">
          <div>
            <label className="label">{t("parent.fees.invoice_to_pay")}</label>
            <select
              className="input-field"
              value={paidInvoiceId}
              onChange={(e) => { setPaidInvoiceId(e.target.value); setAmount(""); }}
            >
              {invoices.filter((i) => Number(i.amount_outstanding) > 0).length === 0 && (
                <option value="">{t("parent.fees.no_outstanding_invoices")}</option>
              )}
              {invoices.filter((i) => Number(i.amount_outstanding) > 0).map((i) => (
                <option key={i.invoice_id} value={i.invoice_id}>
                  {`${i.invoice_number} — ${formatKES(i.amount_outstanding)}`}
                </option>
              ))}
            </select>
          </div>
          <Input
            label={t("parent.fees.mpesa_phone")}
            type="tel"
            value={phone}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPhone(e.target.value)}
            placeholder="07XX XXX XXX"
          />
          <Input
            label={t("parent.amount")}
            type="number"
            value={amount}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAmount(e.target.value)}
            placeholder={formatMoney(outstandingFor(paidInvoiceId))}
          />
          <Button variant="primary" type="submit" fullWidth loading={processing} disabled={processing || !phone}>
            {processing ? t("parent.fees.sending_stk") : t("parent.initiate_mpesa")}
          </Button>
          {lastStatus === "pending" && (
            <div className="text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2" role="status">
              <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t("parent.fees.stk_pending")}</span>
              {pollSecondsRemaining > 0 && (
                <span className="font-mono font-semibold ml-1 tabular-nums">
                  ({t("parent.fees.seconds_remaining", { count: pollSecondsRemaining })})
                </span>
              )}
            </div>
          )}
          {lastStatus === "confirmed" && (
            <div className="text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2" role="status">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t("parent.fees.confirmed")}</span>
            </div>
          )}
          {lastStatus === "rejected" && (
            <div className="text-sm text-amber-600 dark:text-amber-300">{t("parent.fees.not_enabled")}</div>
          )}
          {lastStatus === "failed" && (
            <div className="text-sm text-red-600 dark:text-red-300">{t("parent.fees.could_not_initiate")}</div>
          )}
          <p className="text-caption text-muted">{t("parent.fees.callback_note")}</p>
        </form>
      </Card>
    </div>
  );
}

import { api } from "../../lib/api";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import Card from "../../components/atoms/Card";
import Button from "../../components/atoms/Button";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { Download } from "lucide-react";
import { formatStatus } from "../../lib/status";

interface Receipt {
  receipt_id: string;
  receipt_number: string;
  amount: number;
  date: string;
  status: string;
  method: string;
}

export default function ParentReceiptsPage() {
  const { t } = useTranslation();
  const [state, setState] = useState<"loading" | "content" | "empty" | "error">("loading");
  const [receipts, setReceipts] = useState<Receipt[]>([]);

  useEffect(() => {
    let alive = true;
    // Payments are persona-scoped server-side: parents see only their
    // children's receipts. payment rows carry payment_reference/source/recorded_at.
    api
      .get("/finance/parent/payments")
      .then((r) => {
        if (!alive) return;
        const rows = Array.isArray(r.data) ? r.data : [];
        setReceipts(rows.map((p: any) => ({
          receipt_id: p.payment_id || p.receipt_id,
          receipt_number: p.payment_reference || p.receipt_number,
          amount: Number(p.amount) || 0,
          date: String(p.recorded_at || p.date || "").slice(0, 10),
          status: p.status || "COMPLETED",
          method: p.source || p.method || "CASH",
        })));
        setState("content");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, []);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" message={'Failed to load receipts'} />;
  if (receipts.length === 0) return <ViewState state="empty" message={'No receipts'} />;

  return (
    <div className="p-4 space-y-4">
      <h1 className="text-display font-display">{t("parent.receipts")}</h1>
      <Card className="p-4">
        <DataTable
          data={receipts}
          columns={[
            { key: "receipt_number", header: t("receipt_number") },
            { key: "amount", header: t("amount"), render: (row: any) => `KES ${row.amount.toLocaleString()}` },
            { key: "date", header: t("date") },
            { key: "status", header: t("status"), render: (row: any) => <BadgeVariant row={row} /> },
            { key: "method", header: t("method") },
          ]}
          emptyMessage={'No receipts'}
          keyField="receipt_id"
        />
        <div className="mt-4 flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const header = ["Receipt No.", "Amount (KES)", "Date", "Status", "Method"];
              const lines = receipts.map((r) => [r.receipt_number, r.amount, r.date, r.status, r.method].join(","));
              const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = "fee-receipts.csv";
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Download Statement (CSV)
          </Button>
        </div>
      </Card>
    </div>
  );
}

function BadgeVariant({ row }: { row: any }) {
  const colors: Record<string, string> = {
    COMPLETED: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
    PENDING: "bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800",
    FAILED: "bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800",
  };
  return (
    <span className={`inline-flex px-2.5 py-0.5 rounded-md text-xs font-semibold border ${colors[row.status] || "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border-slate-200 dark:border-slate-700 dark:border-slate-600"}`}>
      {formatStatus(row.status, "payment")}
    </span>
  );
}

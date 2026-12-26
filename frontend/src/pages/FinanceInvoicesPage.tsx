import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import ViewState from "../components/organisms/ViewState";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import { formatStatus } from "../lib/status";
import { formatKES } from "../utils/currency";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";

type FeeCategory = {
  category_id: string;
  code: string;
  name: string;
};

type InvoiceLine = {
  line_id: string;
  category_id: string;
  category_code?: string;
  description: string;
  quantity: number;
  unit_amount: number;
  line_amount: number;
  status?: string;
  outstanding?: number | string;
};

export default function FinanceInvoicesPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [linesModalOpen, setLinesModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<any>(null);
  const [learners, setLearners] = useState<{ id: string; label: string }[]>([]);
  const [categories, setCategories] = useState<FeeCategory[]>([]);
  const [invoiceLines, setInvoiceLines] = useState<InvoiceLine[]>([]);
  const [linesLoading, setLinesLoading] = useState(false);
  const invoiceFormInit = () => ({ learner_id: "", term_id: "", amount: "", due_date: "" });
  const [invoiceForm, setInvoiceForm] = useState<{ learner_id: string; term_id: string; amount: string; due_date: string }>(invoiceFormInit);
  const [creating, setCreating] = useState(false);
  const [addingLine, setAddingLine] = useState(false);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    const amount = parseFloat(invoiceForm.amount);
    if (!invoiceForm.learner_id || !Number.isFinite(amount) || amount <= 0) {
      toast("Select a learner and enter an amount greater than zero", { type: "error" });
      setCreating(false);
      return;
    }
    try {
      await api.post("/finance/invoices", {
        learner_id: invoiceForm.learner_id,
        term_id: invoiceForm.term_id || undefined,
        total_amount: amount,
        due_date: invoiceForm.due_date || undefined,
      });
      toast("Invoice generated successfully!", { type: "success" });
      setModalOpen(false);
      setInvoiceForm(invoiceFormInit());
      loadInvoices();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create invoice", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  const openInvoiceLines = async (inv: any) => {
    setSelectedInvoice(inv);
    setLinesLoading(true);
    try {
      const [linesRes, catsRes] = await Promise.all([
        api.get(`/finance/invoices/${inv.invoice_id}/lines`),
        api.get("/finance/fee-categories"),
      ]);
      setInvoiceLines(Array.isArray(linesRes.data) ? linesRes.data : []);
      setCategories(Array.isArray(catsRes.data) ? catsRes.data : []);
    } catch {
      setInvoiceLines([]);
      setCategories([]);
    } finally {
      setLinesLoading(false);
      setLinesModalOpen(true);
    }
  };

  const handleAddLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    const categoryId = (e.target as HTMLFormElement).elements.namedItem("category_id") as HTMLSelectElement;
    const description = (e.target as HTMLFormElement).elements.namedItem("description") as HTMLInputElement;
    const quantity = (e.target as HTMLFormElement).elements.namedItem("quantity") as HTMLInputElement;
    const unitAmount = (e.target as HTMLFormElement).elements.namedItem("unit_amount") as HTMLInputElement;
    if (!categoryId.value || !description.value.trim() || !quantity.value || !unitAmount.value) {
      toast("Fill all fields", { type: "error" });
      return;
    }
    setAddingLine(true);
    try {
      await api.post(`/finance/invoices/${selectedInvoice.invoice_id}/lines`, {
        category_id: categoryId.value,
        description: description.value.trim(),
        quantity: parseInt(quantity.value, 10),
        unit_amount: parseFloat(unitAmount.value),
        academic_year_id: selectedInvoice.academic_year_id,
        term_id: selectedInvoice.term_id,
      });
      toast("Line added", { type: "success" });
      const linesRes = await api.get(`/finance/invoices/${selectedInvoice.invoice_id}/lines`);
      setInvoiceLines(Array.isArray(linesRes.data) ? linesRes.data : []);
      (e.target as HTMLFormElement).reset();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to add line", { type: "error" });
    } finally {
      setAddingLine(false);
    }
  };

  const [invoices, setInvoices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const { t } = useTranslation();
  const { toast } = useToast();

  const loadInvoices = useCallback(() => {
    setLoadFailed(false);
    api
      .get("/finance/invoices")
      .then((res) => {
        setInvoices(Array.isArray(res.data) ? res.data : []);
        setLoading(false);
      })
      .catch(() => {
        setLoadFailed(true);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadInvoices();
    api.get("/learners").then((res) => {
      const rows: any[] = Array.isArray(res.data) ? res.data : [];
      setLearners(rows.map((l) => ({
        id: l.learner_id,
        label: `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() || l.learner_id,
      })));
    }).catch(() => {});
  }, [loadInvoices]);

  const learnerName = (id: string) => learners.find((l) => l.id === id)?.label || id || "—";
  const categoryName = (id: string) => categories.find((c) => c.category_id === id)?.name || id || "—";

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-display">Invoices</h1>
            <p className="text-caption mt-1">
              Generate learner fee invoices and inspect itemized fee lines.
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={() => setModalOpen(true)}>
            Generate invoice
          </button>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={7} />
        ) : loadFailed && invoices.length === 0 ? (
          <ViewState state="error" onRetry={loadInvoices} />
        ) : (
          <Card padded={false}>
            <DataTable
              embedded
              data={invoices}
              emptyMessage="No invoices found"
              columns={[
                {
                  key: "invoice_number",
                  header: "Invoice No.",
                  render: (r) => <span className="font-mono text-xs">{r.invoice_number}</span>,
                },
                { key: "learner_id", header: "Learner", render: (r) => learnerName(r.learner_id) },
                {
                  key: "status",
                  header: "Status",
                  render: (r) => {
                    const st = String(r.status || "").toUpperCase();
                    return (
                      <Badge variant={st === "PAID" ? "success" : st === "OVERDUE" ? "danger" : "warning"}>
                        {formatStatus(r.status, "invoice")}
                      </Badge>
                    );
                  },
                },
                {
                  key: "total_amount",
                  header: "Total",
                  render: (r) => (
                    <span className="tabular-nums">
                      {r.total_amount != null ? formatKES(Number(r.total_amount)) : "—"}
                    </span>
                  ),
                },
                {
                  key: "amount_paid",
                  header: "Paid",
                  render: (r) => (
                    <span className="tabular-nums text-success">
                      {r.amount_paid != null ? formatKES(Number(r.amount_paid)) : "—"}
                    </span>
                  ),
                },
                {
                  key: "amount_outstanding",
                  header: "Outstanding",
                  render: (r) => (
                    <span className="tabular-nums font-medium">
                      {r.amount_outstanding != null ? formatKES(Number(r.amount_outstanding)) : "—"}
                    </span>
                  ),
                },
                {
                  key: "actions",
                  header: "Actions",
                  sortable: false,
                  render: (r) => (
                    <button
                      type="button"
                      className="text-xs font-medium text-brand-800 hover:underline"
                      onClick={() => openInvoiceLines(r)}
                    >
                      View lines
                    </button>
                  ),
                },
              ]}
            />
          </Card>
        )}

        {/* Generate Invoice Modal */}
        <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title="Generate invoice" className="max-w-md">
          <form onSubmit={handleCreateInvoice} className="space-y-4">
            <label className="block space-y-1">
              <span className="label flex items-center">
                Learner
                <HelpTip text="Only active learners in this school are listed. The invoice is issued in this tenant's name and currency." />
              </span>
              <select
                required
                value={invoiceForm.learner_id}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, learner_id: e.target.value })}
                className="input-field"
              >
                <option value="">Select learner…</option>
                {learners.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="label flex items-center">
                Amount (KES)
                <HelpTip text="This becomes the invoice total and the opening outstanding balance. Payments allocate against it oldest-invoice first." />
              </span>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={invoiceForm.amount}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, amount: e.target.value })}
                className="input-field tabular-nums"
              />
            </label>
            <label className="block space-y-1">
              <span className="label flex items-center">
                Due date (optional)
                <HelpTip text="Used for reminders and for ordering unpaid invoices. Leave blank if the school does not bill to a fixed date." />
              </span>
              <input
                type="date"
                value={invoiceForm.due_date}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, due_date: e.target.value })}
                className="input-field"
              />
            </label>
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 bg-white pt-4 pb-1">
              <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={creating}>
                {creating ? "Generating…" : "Generate"}
              </button>
            </div>
          </form>
        </Dialog>

        {/* Invoice Lines Modal */}
        <Dialog
          open={linesModalOpen}
          onClose={() => { setLinesModalOpen(false); setSelectedInvoice(null); setInvoiceLines([]); }}
          title={selectedInvoice ? `Lines for ${selectedInvoice.invoice_number}` : "Invoice lines"}
          className="max-w-3xl"
        >
          {linesLoading ? (
            <Skeleton rows={5} columns={5} />
          ) : (
            <div className="space-y-5">
              <Card padded={false}>
                <DataTable
                  embedded
                  data={invoiceLines}
                  emptyMessage="No lines on this invoice"
                  columns={[
                    { key: "category_id", header: "Category", render: (r) => categoryName(r.category_id) },
                    { key: "description", header: "Description" },
                    { key: "quantity", header: "Qty", render: (r) => <span className="tabular-nums">{r.quantity}</span> },
                    {
                      key: "unit_amount",
                      header: "Unit amount",
                      render: (r) => <span className="tabular-nums">{formatKES(Number(r.unit_amount || 0))}</span>,
                    },
                    {
                      key: "line_amount",
                      header: "Line amount",
                      render: (r) => <span className="tabular-nums font-medium">{formatKES(Number(r.line_amount || 0))}</span>,
                    },
                    {
                      key: "outstanding",
                      header: "Still owed",
                      render: (r) => (
                        <span className="tabular-nums">
                          {r.outstanding != null ? formatKES(Number(r.outstanding)) : formatKES(Number(r.line_amount || 0))}
                        </span>
                      ),
                    },
                    {
                      key: "status",
                      header: "Status",
                      render: (r) => formatStatus(r.status || "BILLED", "invoice"),
                    },
                  ]}
                />
              </Card>
              <div className="border-t border-slate-200 pt-4">
                <h4 className="text-sm font-semibold text-slate-900 mb-3">Add line</h4>
                <form onSubmit={handleAddLine} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <select name="category_id" required className="input-field">
                      <option value="">Category…</option>
                      {categories.map((c) => (
                        <option key={c.category_id} value={c.category_id}>{c.code} — {c.name}</option>
                      ))}
                    </select>
                    <input name="description" required placeholder="Description" className="input-field" />
                    <input name="quantity" type="number" min="1" required defaultValue="1" className="input-field tabular-nums" />
                    <input name="unit_amount" type="number" step="0.01" min="0.01" required placeholder="Unit amount" className="input-field tabular-nums" />
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" className="btn-primary" disabled={addingLine}>
                      {addingLine ? "Adding…" : "Add line"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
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
  const [runOpen, setRunOpen] = useState(false);
  const [runYears, setRunYears] = useState<any[]>([]);
  const [runTerms, setRunTerms] = useState<any[]>([]);
  const [runGrades, setRunGrades] = useState<any[]>([]);
  const [runForm, setRunForm] = useState({
    academic_year_id: "",
    term_id: "",
    scope: "ALL" as "ALL" | "GRADES" | "LEARNERS",
    grade_ids: [] as string[],
    learner_ids: [] as string[],
    due_date: "",
  });
  const [runPreview, setRunPreview] = useState<any>(null);
  const [runBusy, setRunBusy] = useState(false);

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

  const loadRunOptions = useCallback(() => {
    api.get("/calendar/years").then((r) => {
      const rows = Array.isArray(r.data) ? r.data : [];
      setRunYears(rows);
      const current = rows.find((y: any) => y.is_current) || rows[0];
      setRunForm((f) => (f.academic_year_id ? f : { ...f, academic_year_id: current?.year_id || "" }));
    }).catch(() => {});
    api.get("/structure/grades").then((r) => setRunGrades(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!runOpen) return;
    if (runForm.academic_year_id) {
      api.get(`/calendar/terms?year_id=${encodeURIComponent(runForm.academic_year_id)}`)
        .then((r) => {
          const rows = Array.isArray(r.data) ? r.data : [];
          setRunTerms(rows);
          setRunForm((f) => ({
            ...f,
            term_id: rows.some((t: any) => t.term_id === f.term_id) ? f.term_id : (rows.find((t: any) => t.is_current)?.term_id || rows[0]?.term_id || ""),
          }));
          setRunPreview(null);
        })
        .catch(() => setRunTerms([]));
    } else {
      setRunTerms([]);
    }
  }, [runOpen, runForm.academic_year_id]);

  const openRun = () => {
    setRunPreview(null);
    loadRunOptions();
    setRunOpen(true);
  };

  const runPayload = () => ({
    academic_year_id: runForm.academic_year_id,
    term_id: runForm.term_id,
    grade_ids: runForm.scope === "GRADES" ? runForm.grade_ids : undefined,
    learner_ids: runForm.scope === "LEARNERS" ? runForm.learner_ids : undefined,
    due_date: runForm.due_date || undefined,
  });

  const runScopeReady = () => {
    if (!runForm.academic_year_id || !runForm.term_id) return false;
    if (runForm.scope === "GRADES" && runForm.grade_ids.length === 0) return false;
    if (runForm.scope === "LEARNERS" && runForm.learner_ids.length === 0) return false;
    return true;
  };

  const previewInvoiceRun = async () => {
    if (!runScopeReady()) {
      toast("Select the academic year, term, and at least one grade or learner.", { type: "error" });
      return;
    }
    setRunBusy(true);
    try {
      const res = await api.post("/finance/invoice-runs?dry_run=true", runPayload());
      setRunPreview(res.data);
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not preview this invoice run", { type: "error" });
    } finally {
      setRunBusy(false);
    }
  };

  const postInvoiceRun = async () => {
    if (!runPreview) return;
    setRunBusy(true);
    try {
      const res = await api.post("/finance/invoice-runs", runPayload());
      toast(`Generated ${res.data?.invoice_count ?? 0} invoice(s); skipped ${res.data?.skipped ?? 0} already billed.`, { type: "success" });
      setRunOpen(false);
      setRunPreview(null);
      loadInvoices();
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not generate invoices", { type: "error" });
    } finally {
      setRunBusy(false);
    }
  };

  const toggleRunId = (field: "grade_ids" | "learner_ids", id: string) => {
    setRunForm((f) => ({
      ...f,
      [field]: f[field].includes(id) ? f[field].filter((x) => x !== id) : [...f[field], id],
    }));
    setRunPreview(null);
  };

  useEffect(() => {
    loadInvoices();
    loadRunOptions();
    api.get("/learners").then((res) => {
      const rows: any[] = Array.isArray(res.data) ? res.data : [];
      setLearners(rows.map((l) => ({
        id: l.learner_id,
        label: `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() || l.learner_id,
      })));
    }).catch(() => {});
  }, [loadInvoices, loadRunOptions]);

  const learnerName = (id: string) => learners.find((l) => l.id === id)?.label || id || "—";

  const handleExport = (format: "csv" | "xlsx") => {
    const url = `/exports/invoices?format=${format}`;
    api.get(url, { responseType: "blob" }).then((r) => {
      const blob = new Blob([r.data]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `invoices.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    }).catch(() => toast("Export failed", { type: "error" }));
  };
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
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={openRun}>
              Generate term invoices
            </button>
            <button type="button" className="btn-primary" onClick={() => setModalOpen(true)}>
              Single invoice
            </button>
            <button type="button" className="btn-secondary" onClick={() => handleExport("csv")}>
              Export CSV
            </button>
            <button type="button" className="btn-secondary" onClick={() => handleExport("xlsx")}>
              Export XLSX
            </button>
          </div>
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
                    <span className="tabular-nums text-success-700">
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

        {/* Term invoice run: bills every active learner from the fee structures in scope. */}
        <Dialog open={runOpen} onClose={() => setRunOpen(false)} title="Generate term invoices" className="max-w-xl">
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Bills learners from the fee structures for the year. Structures set to “All grades” apply to every learner;
              grade, residence and opt-in rules narrow the bill. Learners already billed for the year and term are skipped.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="label">Academic year</span>
                <select
                  className="input-field"
                  value={runForm.academic_year_id}
                  onChange={(e) => { setRunForm({ ...runForm, academic_year_id: e.target.value, term_id: "" }); setRunPreview(null); }}
                >
                  <option value="">Select year…</option>
                  {runYears.map((y) => (
                    <option key={y.year_id} value={y.year_id}>{y.year_label} {y.is_current ? "(current)" : ""}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="label">Term</span>
                <select
                  className="input-field"
                  value={runForm.term_id}
                  onChange={(e) => { setRunForm({ ...runForm, term_id: e.target.value }); setRunPreview(null); }}
                >
                  <option value="">Select term…</option>
                  {runTerms.map((t) => (
                    <option key={t.term_id} value={t.term_id}>{t.term_label || `Term ${t.term_number}`} {t.is_current ? "(current)" : ""}</option>
                  ))}
                </select>
              </label>
            </div>

            <fieldset className="space-y-2">
              <legend className="label">Who gets billed?</legend>
              {([
                ["ALL", "All active students"],
                ["GRADES", "Specific grades"],
                ["LEARNERS", "Specific learners"],
              ] as const).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="run-scope"
                    checked={runForm.scope === value}
                    onChange={() => { setRunForm({ ...runForm, scope: value }); setRunPreview(null); }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>

            {runForm.scope === "GRADES" && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 p-2 grid grid-cols-2 gap-1">
                {runGrades.length === 0 && <span className="text-xs text-slate-500 dark:text-slate-400 p-1">No grades configured.</span>}
                {runGrades.map((g) => (
                  <label key={g.grade_id} className="flex items-center gap-2 text-sm p-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={runForm.grade_ids.includes(g.grade_id)}
                      onChange={() => toggleRunId("grade_ids", g.grade_id)}
                    />
                    <span>{g.grade_label}</span>
                  </label>
                ))}
              </div>
            )}

            {runForm.scope === "LEARNERS" && (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 p-2 space-y-1">
                {learners.length === 0 && <span className="text-xs text-slate-500 dark:text-slate-400 p-1">No learners found.</span>}
                {learners.map((l) => (
                  <label key={l.id} className="flex items-center gap-2 text-sm p-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={runForm.learner_ids.includes(l.id)}
                      onChange={() => toggleRunId("learner_ids", l.id)}
                    />
                    <span>{l.label}</span>
                  </label>
                ))}
              </div>
            )}

            <label className="block space-y-1">
              <span className="label">Due date (optional)</span>
              <input
                type="date"
                value={runForm.due_date}
                onChange={(e) => { setRunForm({ ...runForm, due_date: e.target.value }); setRunPreview(null); }}
                className="input-field"
              />
            </label>

            {runPreview && (
              <div className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm">
                <div className="font-semibold text-brand-900">Preview</div>
                <div className="mt-1 grid grid-cols-3 gap-2">
                  <div><span className="block text-xs text-slate-500 dark:text-slate-400">Invoices</span>{runPreview.invoice_count ?? 0}</div>
                  <div><span className="block text-xs text-slate-500 dark:text-slate-400">Fee lines</span>{runPreview.line_count ?? 0}</div>
                  <div><span className="block text-xs text-slate-500 dark:text-slate-400">Total</span>{formatKES(Number(runPreview.total_amount || 0))}</div>
                </div>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                  No invoices are saved yet. Review the scope, then generate. Existing invoices for this term are skipped.
                </p>
              </div>
            )}

            <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 pt-4 pb-1">
              <button type="button" className="btn-secondary" onClick={() => setRunOpen(false)}>Cancel</button>
              <button type="button" className="btn-secondary" onClick={previewInvoiceRun} disabled={runBusy || !runScopeReady()}>
                {runBusy && !runPreview ? "Checking…" : "Preview"}
              </button>
              <button type="button" className="btn-primary" onClick={postInvoiceRun} disabled={runBusy || !runPreview || (runPreview.invoice_count ?? 0) === 0}>
                {runBusy && runPreview ? "Generating…" : "Generate invoices"}
              </button>
            </div>
          </div>
        </Dialog>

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
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 pt-4 pb-1">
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
              <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Add line</h4>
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
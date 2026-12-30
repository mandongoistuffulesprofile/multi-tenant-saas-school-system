import { useState, useEffect, useCallback } from "react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Skeleton from "../components/atoms/Skeleton";
import ViewState from "../components/organisms/ViewState";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import { useToast } from "../components/toast/ToastProvider";
import { formatMoney } from "../lib/money";

export default function FinanceFeeStructuresPage() {
  const [structures, setStructures] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [grades, setGrades] = useState<{ grade_id: string; grade_label: string }[]>([]);
  const [years, setYears] = useState<{ year_id: string; year_label: string; is_current: boolean }[]>([]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    academic_year_id: "",
    grade_id: "",
    category_id: "",
    residence_type: "ALL",
    amount_per_term: "",
    amount_per_year: "",
    currency: "KES",
    is_mandatory: true,
    payment_frequency: "PER_TERM",
    due_day: "5",
  });
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const { toast } = useToast();

  const loadAll = useCallback(() => {
    setLoadFailed(false);
    return Promise.all([
      api.get("/finance/fee-structures").then((r) => setStructures(Array.isArray(r.data) ? r.data : [])),
      api.get("/finance/fee-categories").then((r) => setCategories(Array.isArray(r.data) ? r.data : [])),
      api.get("/structure/grades").then((r) => setGrades(Array.isArray(r.data) ? r.data : [])).catch(() => {}),
      api.get("/calendar/years").then((r) => setYears(Array.isArray(r.data) ? r.data : [])).catch(() => {}),
    ])
      .catch(() => {
        // An empty list would read as "no fee structures yet". Say it failed.
        setLoadFailed(true);
        toast("Could not load fee structures.", { type: "error" });
      })
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const refresh = () =>
    api.get("/finance/fee-structures").then((r) => setStructures(Array.isArray(r.data) ? r.data : []));

  const currentYear = years.find((y) => y.is_current) || years[0];
  const gradeLabelFor = (id: string) => (id === "ALL" ? "All grades (all students)" : grades.find((g) => g.grade_id === id)?.grade_label || id || "All grades");
  const categoryLabelFor = (r: any) =>
    r.category_name || categories.find((c) => c.category_id === r.category_id)?.name || r.category_code || "—";

  const openModal = () => {
    setForm({
      academic_year_id: currentYear?.year_id || "",
      grade_id: grades[0]?.grade_id || "",
      category_id: "",
      residence_type: "ALL",
      amount_per_term: "",
      amount_per_year: "",
      currency: "KES",
      is_mandatory: true,
      payment_frequency: "PER_TERM",
      due_day: "5",
    });
    setOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.category_id || !form.grade_id || !form.academic_year_id) {
      toast("Select a fee category, grade, and academic year.", { type: "error" });
      return;
    }
    setSaving(true);
    try {
      await api.post("/finance/fee-structures", {
        ...form,
        amount_per_term: form.amount_per_term,
        amount_per_year: form.amount_per_year,
        due_day: Number(form.due_day) || 5,
      });
      toast(`Fee structure saved for ${gradeLabelFor(form.grade_id)}. It will apply when generating term invoices.`, {
        title: "Fee structure created",
        type: "success",
      });
      setOpen(false);
      await refresh();
    } catch (err: any) {
      toast(err?.response?.data?.message || "Could not save this fee structure. Check duplicate grade/category rules.", {
        title: "Save failed",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const residenceLabels: Record<string, string> = {
    ALL: "All learners",
    DAY_SCHOLAR_WITH_LUNCH: "Day scholar (lunch)",
    DAY_SCHOLAR_NO_LUNCH: "Day scholar (no lunch)",
    BOARDER_FULL: "Full boarder",
    BOARDER_WEEKLY: "Weekly boarder",
  };

  return (
    <ErrorBoundary>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-display">Fee Structures</h1>
            <p className="text-body">
              Set KES amounts per grade, residence mode (Day vs Boarder), and academic year.
            </p>
          </div>
          <Button variant="primary" onClick={openModal}>
            Add Fee Structure
          </Button>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={6} />
        ) : loadFailed && structures.length === 0 ? (
          <ViewState state="error" onRetry={() => void loadAll()} />
        ) : (
          <DataTable
            data={structures}
            emptyMessage="No fee structures configured yet."
            columns={[
              { key: "grade_id", header: "Grade", render: (r) => gradeLabelFor(r.grade_id) },
              { key: "category_code", header: "Category", render: (r) => categoryLabelFor(r) },
              {
                key: "residence_type",
                header: "Applies To",
                render: (r) => residenceLabels[r.residence_type] ?? r.residence_type ?? "All learners",
              },
              {
                key: "amount_per_term",
                header: "Per Term",
                render: (r) => (
                  <span className="tabular-nums font-medium">
                    {r.amount_per_term != null ? `KES ${formatMoney(r.amount_per_term)}` : "—"}
                  </span>
                ),
              },
              {
                key: "amount_per_year",
                header: "Per Year",
                render: (r) => (
                  <span className="tabular-nums">
                    {r.amount_per_year != null ? `KES ${formatMoney(r.amount_per_year)}` : "—"}
                  </span>
                ),
              },
              {
                key: "payment_frequency",
                header: "Frequency",
                render: (r) => (r.payment_frequency ? String(r.payment_frequency).replace(/_/g, " ") : "—"),
              },
              {
                key: "is_mandatory",
                header: "Requirement",
                render: (r) => (
                  <Badge variant={r.is_mandatory ? "info" : "default"}>
                    {r.is_mandatory ? "Mandatory" : "Optional"}
                  </Badge>
                ),
              },
            ]}
          />
        )}

        <Dialog open={open} onClose={() => setOpen(false)} title="Add Fee Structure" className="max-w-lg">
          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Fee Category" required>
              <select
                className="input-field"
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                required
              >
                <option value="">Select category…</option>
                {categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Applies To (Residence Mode)">
              <select
                className="input-field"
                value={form.residence_type}
                onChange={(e) => setForm({ ...form, residence_type: e.target.value })}
              >
                <option value="ALL">All learners (school-wide)</option>
                <option value="DAY_SCHOLAR_WITH_LUNCH">Day scholar (with lunch)</option>
                <option value="DAY_SCHOLAR_NO_LUNCH">Day scholar (no lunch)</option>
                <option value="BOARDER_FULL">Full boarder</option>
                <option value="BOARDER_WEEKLY">Weekly boarder</option>
              </select>
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Grade" required>
                <select
                  className="input-field"
                  value={form.grade_id}
                  onChange={(e) => setForm({ ...form, grade_id: e.target.value })}
                  required
                >
                  <option value="">Select grade…</option>
                  <option value="ALL">All grades (all students)</option>
                  {grades.map((g) => (
                    <option key={g.grade_id} value={g.grade_id}>
                      {g.grade_label}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Academic Year" required>
                <select
                  className="input-field"
                  value={form.academic_year_id}
                  onChange={(e) => setForm({ ...form, academic_year_id: e.target.value })}
                  required
                >
                  <option value="">Select year…</option>
                  {years.map((y) => (
                    <option key={y.year_id} value={y.year_id}>
                      {y.year_label} {y.is_current ? "(current)" : ""}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Amount Per Term (KES)" required>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 15000"
                  value={form.amount_per_term}
                  onChange={(e) => {
                    const perTerm = e.target.value;
                    const num = parseFloat(perTerm);
                    setForm({
                      ...form,
                      amount_per_term: perTerm,
                      amount_per_year: Number.isFinite(num) && num > 0 && !form.amount_per_year ? String(num * 3) : form.amount_per_year,
                    });
                  }}
                  required
                />
              </FormField>
              <FormField label="Amount Per Year (KES)" required helper="Typically 3× termly amount.">
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 45000"
                  value={form.amount_per_year}
                  onChange={(e) => setForm({ ...form, amount_per_year: e.target.value })}
                  required
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Payment Frequency">
                <select
                  className="input-field"
                  value={form.payment_frequency}
                  onChange={(e) => setForm({ ...form, payment_frequency: e.target.value })}
                >
                  <option value="PER_TERM">Per Term</option>
                  <option value="PER_YEAR">Per Year</option>
                  <option value="ONCE">One-off</option>
                </select>
              </FormField>
              <FormField label="Due Day of Month" helper="Day of the month fees fall due (1–28).">
                <Input
                  type="number"
                  min="1"
                  max="28"
                  value={form.due_day}
                  onChange={(e) => setForm({ ...form, due_day: e.target.value })}
                />
              </FormField>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_mandatory}
                onChange={(e) => setForm({ ...form, is_mandatory: e.target.checked })}
              />
              <span>Mandatory for all learners in this grade / residence group (optional categories are billed only to learners who opt in)</span>
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" loading={saving}>
                Save Fee Structure
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
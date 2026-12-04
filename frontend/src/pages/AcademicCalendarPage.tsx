import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import Input from "../components/atoms/Input";
import Button from "../components/atoms/Button";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { useAuthStore } from "../lib/authStore";
import { SCHOOL_ADMIN_ROLES } from "../lib/roles";

type AcademicYear = {
  year_id: string;
  year_label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
};

type Term = {
  term_id: string;
  year_id: string;
  term_number: number;
  term_label: string;
  start_date: string;
  end_date: string;
  midterm_start?: string;
  midterm_end?: string;
  is_current: boolean;
};

type ExamWindow = {
  window_id: string;
  exam_type: string;
  window_label: string;
  start_date: string;
  end_date: string;
};

const emptyTerm = (yearID = "") => ({
  year_id: yearID,
  term_label: "",
  start_date: "",
  end_date: "",
  midterm_start: "",
  midterm_end: "",
  is_current: false,
});

const emptyYear = {
  year_label: "",
  start_date: "",
  end_date: "",
  is_current: false,
};

// en-GB matches the rest of the app (dd/mm/yyyy). The bare
// toLocaleDateString() this replaced followed the device locale, so the same
// term could read 04/03 on one phone and 03/04 on another.
const formatDate = (value?: string) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-GB");
};

// <input type="date"> only accepts YYYY-MM-DD, whatever the API sends.
const inputDate = (value?: string) => (value ? String(value).slice(0, 10) : "");

export default function AcademicCalendarPage() {
  const { t } = useTranslation();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [windows, setWindows] = useState<ExamWindow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<"year" | "term" | "window" | null>(null);
  const { toast } = useToast();
  const { roles } = useAuthStore();
  // Clerks can read the calendar, but every write is restricted to school
  // administrators.
  const canManageCalendar = roles.some((r) => SCHOOL_ADMIN_ROLES.includes(r as any));

  const [yearModal, setYearModal] = useState(false);
  const [yearForm, setYearForm] = useState(emptyYear);
  const [editingYear, setEditingYear] = useState<AcademicYear | null>(null);

  const [termModal, setTermModal] = useState(false);
  const [termForm, setTermForm] = useState(emptyTerm());
  const [editingTerm, setEditingTerm] = useState<Term | null>(null);

  const [windowModal, setWindowModal] = useState(false);
  const [windowForm, setWindowForm] = useState({
    exam_type: "END_TERM",
    window_label: "",
    start_date: "",
    end_date: "",
  });

  const loadCalendar = async () => {
    try {
      const [yRes, tRes, wRes] = await Promise.all([
        api.get("/calendar/years"),
        api.get("/calendar/terms"),
        api.get("/calendar/exam-windows"),
      ]);
      setYears(Array.isArray(yRes.data) ? yRes.data : []);
      setTerms(Array.isArray(tRes.data) ? tRes.data : []);
      setWindows(Array.isArray(wRes.data) ? wRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || t("calendar_page.load_failed"), { type: "error" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCalendar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The server returns field_errors for date order and midterm placement. Show
  // the first one instead of a generic "failed", so the user knows which field
  // to fix.
  const errorMessage = (err: any, fallback: string) => {
    const fieldErrors = err.response?.data?.field_errors;
    if (Array.isArray(fieldErrors) && fieldErrors.length > 0) {
      return fieldErrors[0]?.message || fallback;
    }
    return err.response?.data?.message || fallback;
  };

  const openAddYear = () => {
    setEditingYear(null);
    setYearForm(emptyYear);
    setYearModal(true);
  };

  const openEditYear = (year: AcademicYear) => {
    setEditingYear(year);
    setYearForm({
      year_label: year.year_label,
      start_date: inputDate(year.start_date),
      end_date: inputDate(year.end_date),
      is_current: year.is_current,
    });
    setYearModal(true);
  };

  const handleYearSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving("year");
    try {
      if (editingYear) {
        await api.patch(`/calendar/years/${editingYear.year_id}`, yearForm);
        toast(t("calendar_page.updated_year"), { type: "success" });
      } else {
        await api.post("/calendar/years", yearForm);
        toast(t("calendar_page.added_year"), { type: "success" });
      }
      setYearModal(false);
      setEditingYear(null);
      setYearForm(emptyYear);
      await loadCalendar();
    } catch (err: any) {
      toast(
        errorMessage(
          err,
          editingYear ? t("calendar_page.update_year_failed") : t("calendar_page.add_year_failed")
        ),
        { type: "error" }
      );
    } finally {
      setSaving(null);
    }
  };

  const openAddTerm = () => {
    if (years.length === 0) {
      toast(t("calendar_page.need_year_first"), { type: "error" });
      openAddYear();
      return;
    }
    const year = years.find((y) => y.is_current) ?? years[0];
    setEditingTerm(null);
    setTermForm(emptyTerm(year.year_id));
    setTermModal(true);
  };

  const openEditTerm = (term: Term) => {
    setEditingTerm(term);
    setTermForm({
      year_id: term.year_id,
      term_label: term.term_label,
      start_date: inputDate(term.start_date),
      end_date: inputDate(term.end_date),
      midterm_start: inputDate(term.midterm_start),
      midterm_end: inputDate(term.midterm_end),
      is_current: term.is_current,
    });
    setTermModal(true);
  };

  const handleTermSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!termForm.year_id) {
      toast(t("calendar_page.select_year_error"), { type: "error" });
      return;
    }
    setSaving("term");
    try {
      if (editingTerm) {
        // Partial body: only the fields on this form are sent, so the term id
        // (and every mark pointing at it) is preserved.
        await api.patch(`/calendar/terms/${editingTerm.term_id}`, {
          year_id: termForm.year_id,
          term_label: termForm.term_label,
          start_date: termForm.start_date,
          end_date: termForm.end_date,
          midterm_start: termForm.midterm_start,
          midterm_end: termForm.midterm_end,
          is_current: termForm.is_current,
        });
        toast(t("calendar_page.updated_term"), { type: "success" });
      } else {
        const termNumber =
          Math.max(0, ...terms.filter((t) => t.year_id === termForm.year_id).map((t) => t.term_number)) + 1;
        await api.post("/calendar/terms", { ...termForm, term_number: termNumber });
        toast(t("calendar_page.added_term"), { type: "success" });
      }
      setTermModal(false);
      setEditingTerm(null);
      setTermForm(emptyTerm());
      await loadCalendar();
    } catch (err: any) {
      toast(
        errorMessage(
          err,
          editingTerm ? t("calendar_page.update_term_failed") : t("calendar_page.add_term_failed")
        ),
        { type: "error" }
      );
    } finally {
      setSaving(null);
    }
  };

  const handleAddWindow = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving("window");
    try {
      await api.post("/calendar/exam-windows", windowForm);
      toast(t("calendar_page.added_window"), { type: "success" });
      setWindowModal(false);
      setWindowForm({ exam_type: "END_TERM", window_label: "", start_date: "", end_date: "" });
      await loadCalendar();
    } catch (err: any) {
      toast(errorMessage(err, t("calendar_page.add_window_failed")), { type: "error" });
    } finally {
      setSaving(null);
    }
  };

  const editButton = (label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-caption font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
    >
      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-gray-50 p-4">
        <div className="max-w-6xl mx-auto">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-display">{t("calendar_page.title")}</h2>
              <p className="text-caption text-muted mt-1">
                {t("calendar_page.subtitle", {
                  defaultValue:
                    "Terms and exam windows decide which term a mark belongs to. Correct a wrong date here; marks stay attached.",
                })}
              </p>
            </div>
            {canManageCalendar && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" onClick={openAddYear}>
                  {t("calendar_page.add_year")}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setWindowModal(true)}>
                  {t("calendar_page.add_exam_window")}
                </Button>
                <Button type="button" variant="primary" onClick={openAddTerm}>
                  {t("calendar_page.add_term")}
                </Button>
              </div>
            )}
          </div>

          {loading ? (
            <Skeleton rows={5} columns={4} />
          ) : (
            <div className="space-y-6">
              <DataTable
                data={years}
                emptyMessage={t("calendar_page.empty_years")}
                columns={[
                  { key: "year_label", header: t("calendar_page.year") },
                  { key: "start_date", header: t("calendar_page.starts"), render: (r: AcademicYear) => formatDate(r.start_date) },
                  { key: "end_date", header: t("calendar_page.ends"), render: (r: AcademicYear) => formatDate(r.end_date) },
                  { key: "is_current", header: t("calendar_page.status"), render: (r: AcademicYear) => (r.is_current ? t("calendar_page.current") : "—") },
                  ...(canManageCalendar
                    ? [
                        {
                          key: "edit",
                          header: "",
                          render: (r: AcademicYear) => editButton(t("calendar_page.edit"), () => openEditYear(r)),
                        },
                      ]
                    : []),
                ]}
              />
              <DataTable
                data={terms}
                emptyMessage={t("calendar_page.empty_terms")}
                columns={[
                  { key: "term_label", header: t("calendar_page.term") },
                  { key: "term_number", header: t("calendar_page.no") },
                  { key: "start_date", header: t("calendar_page.starts"), render: (r: Term) => formatDate(r.start_date) },
                  { key: "end_date", header: t("calendar_page.ends"), render: (r: Term) => formatDate(r.end_date) },
                  { key: "is_current", header: t("calendar_page.status"), render: (r: Term) => (r.is_current ? t("calendar_page.current") : "—") },
                  ...(canManageCalendar
                    ? [
                        {
                          key: "edit",
                          header: "",
                          render: (r: Term) => editButton(t("calendar_page.edit"), () => openEditTerm(r)),
                        },
                      ]
                    : []),
                ]}
              />
              <DataTable
                data={windows}
                emptyMessage={t("calendar_page.empty_windows")}
                columns={[
                  { key: "window_label", header: t("calendar_page.window") },
                  { key: "exam_type", header: t("calendar_page.exam") },
                  { key: "start_date", header: t("calendar_page.starts"), render: (r: ExamWindow) => formatDate(r.start_date) },
                  { key: "end_date", header: t("calendar_page.ends"), render: (r: ExamWindow) => formatDate(r.end_date) },
                ]}
              />
            </div>
          )}

          <Dialog
            open={yearModal}
            onClose={() => setYearModal(false)}
            title={editingYear ? t("calendar_page.edit_year") : t("calendar_page.add_year")}
          >
            <form onSubmit={handleYearSubmit} className="space-y-3">
              <Input
                label={t("calendar_page.year_label")}
                required
                placeholder={t("calendar_page.year_placeholder")}
                value={yearForm.year_label}
                onChange={(e) => setYearForm({ ...yearForm, year_label: e.target.value })}
                fullWidth
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  type="date"
                  label={t("calendar_page.start_date")}
                  required
                  value={yearForm.start_date}
                  onChange={(e) => setYearForm({ ...yearForm, start_date: e.target.value })}
                  fullWidth
                />
                <Input
                  type="date"
                  label={t("calendar_page.end_date")}
                  required
                  value={yearForm.end_date}
                  onChange={(e) => setYearForm({ ...yearForm, end_date: e.target.value })}
                  fullWidth
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={yearForm.is_current}
                  onChange={(e) => setYearForm({ ...yearForm, is_current: e.target.checked })}
                />
                {t("calendar_page.make_current_year")}
              </label>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" onClick={() => setYearModal(false)}>
                  {t("calendar_page.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={saving === "year"}>
                  {saving === "year"
                    ? t("calendar_page.saving")
                    : editingYear
                      ? t("calendar_page.save_changes")
                      : t("calendar_page.add_year_submit")}
                </Button>
              </div>
            </form>
          </Dialog>

          <Dialog
            open={termModal}
            onClose={() => setTermModal(false)}
            title={editingTerm ? t("calendar_page.edit_term") : t("calendar_page.add_term")}
          >
            <form onSubmit={handleTermSubmit} className="space-y-3">
              <div className="space-y-1">
                <label className="label" htmlFor="term-year">
                  {t("calendar_page.academic_year")}
                </label>
                <select
                  id="term-year"
                  required
                  value={termForm.year_id}
                  onChange={(e) => setTermForm({ ...termForm, year_id: e.target.value })}
                  className="input-field w-full"
                >
                  <option value="">{t("calendar_page.select_year")}</option>
                  {years.map((y) => (
                    <option key={y.year_id} value={y.year_id}>
                      {y.year_label}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label={t("calendar_page.term_name")}
                required
                placeholder={t("calendar_page.term_placeholder")}
                value={termForm.term_label}
                onChange={(e) => setTermForm({ ...termForm, term_label: e.target.value })}
                fullWidth
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  type="date"
                  label={t("calendar_page.start_date")}
                  required
                  value={termForm.start_date}
                  onChange={(e) => setTermForm({ ...termForm, start_date: e.target.value })}
                  fullWidth
                />
                <Input
                  type="date"
                  label={t("calendar_page.end_date")}
                  required
                  value={termForm.end_date}
                  onChange={(e) => setTermForm({ ...termForm, end_date: e.target.value })}
                  fullWidth
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  type="date"
                  label={t("calendar_page.midterm_start")}
                  value={termForm.midterm_start}
                  onChange={(e) => setTermForm({ ...termForm, midterm_start: e.target.value })}
                  fullWidth
                />
                <Input
                  type="date"
                  label={t("calendar_page.midterm_end")}
                  value={termForm.midterm_end}
                  onChange={(e) => setTermForm({ ...termForm, midterm_end: e.target.value })}
                  fullWidth
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={termForm.is_current}
                  onChange={(e) => setTermForm({ ...termForm, is_current: e.target.checked })}
                />
                {t("calendar_page.make_current_term")}
              </label>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" onClick={() => setTermModal(false)}>
                  {t("calendar_page.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={saving === "term"}>
                  {saving === "term"
                    ? t("calendar_page.saving")
                    : editingTerm
                      ? t("calendar_page.save_changes")
                      : t("calendar_page.add_term_submit")}
                </Button>
              </div>
            </form>
          </Dialog>

          <Dialog
            open={windowModal}
            onClose={() => setWindowModal(false)}
            title={t("calendar_page.add_exam_window")}
          >
            <form onSubmit={handleAddWindow} className="space-y-3">
              <div className="space-y-1">
                <label className="label" htmlFor="window-type">
                  {t("calendar_page.exam_type")}
                </label>
                <select
                  id="window-type"
                  required
                  value={windowForm.exam_type}
                  onChange={(e) => setWindowForm({ ...windowForm, exam_type: e.target.value })}
                  className="input-field w-full"
                >
                  <option value="END_TERM">{t("calendar_page.exam_end_term")}</option>
                  <option value="MID_TERM">{t("calendar_page.exam_mid_term")}</option>
                  <option value="KPSEA">KPSEA</option>
                  <option value="KJSEA">KJSEA</option>
                  <option value="MOCK">{t("calendar_page.exam_mock")}</option>
                </select>
              </div>
              <Input
                label={t("calendar_page.window_label")}
                required
                placeholder={t("calendar_page.window_placeholder")}
                value={windowForm.window_label}
                onChange={(e) => setWindowForm({ ...windowForm, window_label: e.target.value })}
                fullWidth
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  type="date"
                  label={t("calendar_page.start_date")}
                  required
                  value={windowForm.start_date}
                  onChange={(e) => setWindowForm({ ...windowForm, start_date: e.target.value })}
                  fullWidth
                />
                <Input
                  type="date"
                  label={t("calendar_page.end_date")}
                  required
                  value={windowForm.end_date}
                  onChange={(e) => setWindowForm({ ...windowForm, end_date: e.target.value })}
                  fullWidth
                />
              </div>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" onClick={() => setWindowModal(false)}>
                  {t("calendar_page.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={saving === "window"}>
                  {saving === "window" ? t("calendar_page.adding") : t("calendar_page.add_window_submit")}
                </Button>
              </div>
            </form>
          </Dialog>
        </div>
      </div>
    </ErrorBoundary>
  );
}

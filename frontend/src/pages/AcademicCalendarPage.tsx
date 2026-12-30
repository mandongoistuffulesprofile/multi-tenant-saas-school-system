import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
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

type SwitchIntent =
  | { kind: "year"; year: AcademicYear }
  | { kind: "term"; term: Term };

const emptyTerm = (yearID = "") => ({
  year_id: yearID,
  term_label: "",
  start_date: "",
  end_date: "",
  midterm_start: "",
  midterm_end: "",
  is_current: false,
});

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
  const [switchIntent, setSwitchIntent] = useState<SwitchIntent | null>(null);
  const [switching, setSwitching] = useState(false);
  const { toast } = useToast();
  const { roles } = useAuthStore();
  const canManageCalendar = roles.some((r) => SCHOOL_ADMIN_ROLES.includes(r as any));

  const [yearModal, setYearModal] = useState(false);
  const [yearForm, setYearForm] = useState({
    year_label: "",
    start_date: "",
    end_date: "",
    is_current: false,
  });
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

  const yearLabelFor = (yearId: string) => years.find((y) => y.year_id === yearId)?.year_label || "—";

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
    setYearForm({ year_label: "", start_date: "", end_date: "", is_current: false });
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
        toast(`Academic year "${yearForm.year_label}" has been added to the school calendar.`, {
          title: t("calendar_page.added_year"),
          type: "success",
        });
      }
      setYearModal(false);
      setEditingYear(null);
      setYearForm({ year_label: "", start_date: "", end_date: "", is_current: false });
      await loadCalendar();
    } catch (err: any) {
      toast(errorMessage(err, editingYear ? t("calendar_page.update_year_failed") : t("calendar_page.add_year_failed")), {
        type: "error",
      });
    } finally {
      setSaving(null);
    }
  };

  const openTermModal = () => {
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
        // Partial body: the term id (and every mark pointing at it) is kept.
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
        toast(`Added "${termForm.term_label}" under ${yearLabelFor(termForm.year_id)}.`, {
          title: t("calendar_page.added_term"),
          type: "success",
        });
      }
      setTermModal(false);
      setEditingTerm(null);
      setTermForm(emptyTerm());
      await loadCalendar();
    } catch (err: any) {
      toast(errorMessage(err, editingTerm ? t("calendar_page.update_term_failed") : t("calendar_page.add_term_failed")), {
        type: "error",
      });
    } finally {
      setSaving(null);
    }
  };

  const handleAddWindow = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving("window");
    try {
      await api.post("/calendar/exam-windows", windowForm);
      toast(`Created exam window "${windowForm.window_label}". Teachers can now submit marks against it.`, {
        title: t("calendar_page.added_window"),
        type: "success",
      });
      setWindowModal(false);
      setWindowForm({ exam_type: "END_TERM", window_label: "", start_date: "", end_date: "" });
      await loadCalendar();
    } catch (err: any) {
      toast(err.response?.data?.message || t("calendar_page.add_window_failed"), { type: "error" });
    } finally {
      setSaving(null);
    }
  };

  const handleConfirmSwitch = async () => {
    if (!switchIntent) return;
    setSwitching(true);
    try {
      if (switchIntent.kind === "year") {
        await api.patch(`/calendar/years/${switchIntent.year.year_id}/current`);
        toast(`${switchIntent.year.year_label} is now the active academic year across attendance, fees, and assessments.`, {
          title: "Current year updated",
          type: "success",
        });
      } else {
        await api.patch(`/calendar/terms/${switchIntent.term.term_id}/current`);
        toast(
          `${switchIntent.term.term_label} (${yearLabelFor(switchIntent.term.year_id)}) is now the active term for invoicing, registers, and report cards.`,
          {
            title: "Current term updated",
            type: "success",
          },
        );
      }
      setSwitchIntent(null);
      await loadCalendar();
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not update the active calendar period.", {
        title: "Switch failed",
        type: "error",
      });
    } finally {
      setSwitching(false);
    }
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">{t("calendar_page.title")}</h1>
            <p className="text-body">
              Configure your Ministry of Education 3-term school calendar (Term 1 Jan–Apr, Term 2 May–Aug, Term 3 Sep–Nov) and assessment windows.
            </p>
          </div>
          {canManageCalendar && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={openAddYear}>
                {t("calendar_page.add_year")}
              </Button>
              <Button variant="secondary" onClick={() => setWindowModal(true)}>
                {t("calendar_page.add_exam_window")}
              </Button>
              <Button variant="primary" onClick={openTermModal}>
                {t("calendar_page.add_term")}
              </Button>
            </div>
          )}
        </div>

        {loading ? (
          <Skeleton rows={5} columns={4} />
        ) : (
          <div className="space-y-6">
            <div className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Academic Years</h2>
              <DataTable
                data={years}
                emptyMessage={t("calendar_page.empty_years")}
                columns={[
                  { key: "year_label", header: t("calendar_page.year") },
                  { key: "start_date", header: t("calendar_page.starts"), render: (r) => formatDate(r.start_date) },
                  { key: "end_date", header: t("calendar_page.ends"), render: (r) => formatDate(r.end_date) },
                  {
                    key: "is_current",
                    header: t("calendar_page.status"),
                    render: (r) => (
                      <Badge variant={r.is_current ? "success" : "default"}>
                        {r.is_current ? "Current Year" : "Inactive"}
                      </Badge>
                    ),
                  },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) =>
                      canManageCalendar ? (
                        <div className="flex flex-wrap gap-3">
                          <button
                            type="button"
                            className="text-sm font-medium text-brand-800 hover:underline"
                            onClick={() => openEditYear(r)}
                          >
                            {t("calendar_page.edit")}
                          </button>
                          {!r.is_current && (
                            <button
                              type="button"
                              className="text-sm font-medium text-brand-800 hover:underline"
                              onClick={() => setSwitchIntent({ kind: "year", year: r })}
                            >
                              Set as Current
                            </button>
                          )}
                        </div>
                      ) : (
                        "—"
                      ),
                  },
                ]}
              />
            </div>

            <div className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">School Terms</h2>
              <DataTable
                data={terms}
                emptyMessage={t("calendar_page.empty_terms")}
                columns={[
                  { key: "year_id", header: "Academic Year", render: (r) => yearLabelFor(r.year_id) },
                  { key: "term_label", header: t("calendar_page.term") },
                  { key: "term_number", header: t("calendar_page.no") },
                  { key: "start_date", header: t("calendar_page.starts"), render: (r) => formatDate(r.start_date) },
                  { key: "end_date", header: t("calendar_page.ends"), render: (r) => formatDate(r.end_date) },
                  {
                    key: "is_current",
                    header: t("calendar_page.status"),
                    render: (r) => (
                      <Badge variant={r.is_current ? "success" : "default"}>
                        {r.is_current ? "Current Term" : "Inactive"}
                      </Badge>
                    ),
                  },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) =>
                      canManageCalendar ? (
                        <div className="flex flex-wrap gap-3">
                          <button
                            type="button"
                            className="text-sm font-medium text-brand-800 hover:underline"
                            onClick={() => openEditTerm(r)}
                          >
                            {t("calendar_page.edit")}
                          </button>
                          {!r.is_current && (
                            <button
                              type="button"
                              className="text-sm font-medium text-brand-800 hover:underline"
                              onClick={() => setSwitchIntent({ kind: "term", term: r })}
                            >
                              Set as Current
                            </button>
                          )}
                        </div>
                      ) : (
                        "—"
                      ),
                  },
                ]}
              />
            </div>

            <div className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Exam & Assessment Windows</h2>
              <DataTable
                data={windows}
                emptyMessage={t("calendar_page.empty_windows")}
                columns={[
                  { key: "window_label", header: t("calendar_page.window") },
                  { key: "exam_type", header: t("calendar_page.exam") },
                  { key: "start_date", header: t("calendar_page.starts"), render: (r) => formatDate(r.start_date) },
                  { key: "end_date", header: t("calendar_page.ends"), render: (r) => formatDate(r.end_date) },
                ]}
              />
            </div>
          </div>
        )}

        <ConfirmDialog
          open={switchIntent !== null}
          onClose={() => setSwitchIntent(null)}
          onConfirm={handleConfirmSwitch}
          loading={switching}
          variant="warning"
          title={
            switchIntent?.kind === "year"
              ? `Switch current academic year to ${switchIntent.year.year_label}?`
              : switchIntent?.kind === "term"
                ? `Switch active term to ${switchIntent.term.term_label}?`
                : "Switch active period?"
          }
          description="This updates the active school period shown in the top bar and pre-selected across modules."
          consequence="New attendance registers, fee invoices, and end-of-term report batches will default to this period immediately for all staff."
          confirmLabel="Switch Active Period"
        />

        <Dialog
          open={yearModal}
          onClose={() => {
            setYearModal(false);
            setEditingYear(null);
          }}
          title={editingYear ? t("calendar_page.edit_year") : t("calendar_page.add_year")}
          className="max-w-md"
        >
          <form onSubmit={handleYearSubmit} className="space-y-4">
            <FormField label={t("calendar_page.year_label")} required helper="e.g. 2026 or 2027">
              <Input
                id="cal-year-label"
                required
                placeholder="2026"
                value={yearForm.year_label}
                onChange={(e) => setYearForm({ ...yearForm, year_label: e.target.value })}
              />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label={t("calendar_page.start_date")} required>
                <Input
                  id="cal-year-start"
                  type="date"
                  required
                  value={yearForm.start_date}
                  onChange={(e) => setYearForm({ ...yearForm, start_date: e.target.value })}
                />
              </FormField>
              <FormField label={t("calendar_page.end_date")} required>
                <Input
                  id="cal-year-end"
                  type="date"
                  required
                  value={yearForm.end_date}
                  onChange={(e) => setYearForm({ ...yearForm, end_date: e.target.value })}
                />
              </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={yearForm.is_current}
                onChange={(e) => setYearForm({ ...yearForm, is_current: e.target.checked })}
              />
              <span>{t("calendar_page.make_current_year")}</span>
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button type="button" variant="secondary" onClick={() => setYearModal(false)}>
                {t("calendar_page.cancel")}
              </Button>
              <Button type="submit" variant="primary" loading={saving === "year"}>
                {editingYear ? t("calendar_page.save_changes") : t("calendar_page.add_year_submit")}
              </Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={termModal}
          onClose={() => {
            setTermModal(false);
            setEditingTerm(null);
          }}
          title={editingTerm ? t("calendar_page.edit_term") : t("calendar_page.add_term")}
          className="max-w-md"
        >
          <form onSubmit={handleTermSubmit} className="space-y-4">
            <FormField label={t("calendar_page.academic_year")} required>
              <select
                id="cal-term-year"
                required
                className="input-field"
                value={termForm.year_id}
                onChange={(e) => setTermForm({ ...termForm, year_id: e.target.value })}
              >
                <option value="">{t("calendar_page.select_year")}</option>
                {years.map((y) => (
                  <option key={y.year_id} value={y.year_id}>
                    {y.year_label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("calendar_page.term_name")} required helper="Example: Term 1, Term 2, or Term 3">
              <Input
                id="cal-term-label"
                required
                placeholder="Term 1"
                value={termForm.term_label}
                onChange={(e) => setTermForm({ ...termForm, term_label: e.target.value })}
              />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label={t("calendar_page.start_date")} required>
                <Input
                  id="cal-term-start"
                  type="date"
                  required
                  value={termForm.start_date}
                  onChange={(e) => setTermForm({ ...termForm, start_date: e.target.value })}
                />
              </FormField>
              <FormField label={t("calendar_page.end_date")} required>
                <Input
                  id="cal-term-end"
                  type="date"
                  required
                  value={termForm.end_date}
                  onChange={(e) => setTermForm({ ...termForm, end_date: e.target.value })}
                />
              </FormField>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label={t("calendar_page.midterm_start")}>
                <Input
                  id="cal-term-midterm-start"
                  type="date"
                  value={termForm.midterm_start}
                  onChange={(e) => setTermForm({ ...termForm, midterm_start: e.target.value })}
                />
              </FormField>
              <FormField label={t("calendar_page.midterm_end")}>
                <Input
                  id="cal-term-midterm-end"
                  type="date"
                  value={termForm.midterm_end}
                  onChange={(e) => setTermForm({ ...termForm, midterm_end: e.target.value })}
                />
              </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={termForm.is_current}
                onChange={(e) => setTermForm({ ...termForm, is_current: e.target.checked })}
              />
              <span>{t("calendar_page.make_current_term")}</span>
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setTermModal(false);
                  setEditingTerm(null);
                }}
              >
                {t("calendar_page.cancel")}
              </Button>
              <Button type="submit" variant="primary" loading={saving === "term"}>
                {editingTerm ? t("calendar_page.save_changes") : t("calendar_page.add_term_submit")}
              </Button>
            </div>
          </form>
        </Dialog>

        <Dialog open={windowModal} onClose={() => setWindowModal(false)} title={t("calendar_page.add_exam_window")} className="max-w-md">
          <form onSubmit={handleAddWindow} className="space-y-4">
            <FormField label={t("calendar_page.exam_type")} required>
              <select
                id="cal-win-type"
                required
                className="input-field"
                value={windowForm.exam_type}
                onChange={(e) => setWindowForm({ ...windowForm, exam_type: e.target.value })}
              >
                <option value="END_TERM">{t("calendar_page.exam_end_term")}</option>
                <option value="MID_TERM">{t("calendar_page.exam_mid_term")}</option>
                <option value="KPSEA">KPSEA</option>
                <option value="KJSEA">KJSEA</option>
                <option value="MOCK">{t("calendar_page.exam_mock")}</option>
              </select>
            </FormField>
            <FormField label={t("calendar_page.window_label")} required helper="e.g. Term 1 Opener Assessment or Term 2 End-Term">
              <Input
                id="cal-win-label"
                required
                placeholder="Term 1 End-Term"
                value={windowForm.window_label}
                onChange={(e) => setWindowForm({ ...windowForm, window_label: e.target.value })}
              />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label={t("calendar_page.start_date")} required>
                <Input
                  id="cal-win-start"
                  type="date"
                  required
                  value={windowForm.start_date}
                  onChange={(e) => setWindowForm({ ...windowForm, start_date: e.target.value })}
                />
              </FormField>
              <FormField label={t("calendar_page.end_date")} required>
                <Input
                  id="cal-win-end"
                  type="date"
                  required
                  value={windowForm.end_date}
                  onChange={(e) => setWindowForm({ ...windowForm, end_date: e.target.value })}
                />
              </FormField>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button type="button" variant="secondary" onClick={() => setWindowModal(false)}>
                {t("calendar_page.cancel")}
              </Button>
              <Button type="submit" variant="primary" loading={saving === "window"}>
                {t("calendar_page.add_window_submit")}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}

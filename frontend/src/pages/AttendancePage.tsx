import { useState, useEffect, useCallback } from "react";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import { useCustomizationsStore } from "../lib/customizations";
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
import { formatStatus } from "../lib/status";

type ClassGroup = {
  class_group_id: string;
  year_id: string;
  year_label: string;
  grade_id: string;
  grade_label: string;
  stream_id: string;
  stream_name: string;
  learner_count: number;
};
type Year = { year_id: string; year_label: string; is_current: boolean };
type Term = {
  term_id: string;
  year_id: string;
  term_number: number;
  term_label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
};

type RegisterAction =
  | { kind: "close"; register: any }
  | { kind: "delete"; register: any };

export default function AttendancePage() {
  const { tenantId } = useAuthStore();
  const customizations = useCustomizationsStore((s) => s.data);
  const loadCustomizations = useCustomizationsStore((s) => s.load);
  const [registers, setRegisters] = useState<any[]>([]);
  const [marks, setMarks] = useState<any[]>([]);
  const [classGroups, setClassGroups] = useState<ClassGroup[]>([]);
  const [years, setYears] = useState<Year[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [loading, setLoading] = useState(true);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [editingRegister, setEditingRegister] = useState<any>(null);
  const [registerForm, setRegisterForm] = useState({
    class_group_id: "",
    academic_year_id: "",
    term_id: "",
    register_date: "",
    session_type: "MORNING",
  });
  const [savingRegister, setSavingRegister] = useState(false);
  const [actionIntent, setActionIntent] = useState<RegisterAction | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const { toast } = useToast();

  const fmt = (d: any) => {
    if (!d) return "—";
    const dt = new Date(d);
    return isNaN(dt.getTime())
      ? String(d)
      : dt.toLocaleDateString(undefined, {
          weekday: "short",
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rRes, mRes, cgRes, yRes, tRes] = await Promise.all([
        api.get("/attendance/registers"),
        api.get("/attendance/marks"),
        api.get("/structure/class-groups"),
        api.get("/calendar/years"),
        api.get("/calendar/terms"),
      ]);
      setRegisters(Array.isArray(rRes.data) ? rRes.data : []);
      setMarks(Array.isArray(mRes.data) ? mRes.data : []);
      setClassGroups(Array.isArray(cgRes.data) ? cgRes.data : []);
      setYears(Array.isArray(yRes.data) ? yRes.data : []);
      setTerms(Array.isArray(tRes.data) ? tRes.data : []);
    } catch {
      toast("Could not load attendance registers. Please retry.", { type: "error" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadCustomizations(tenantId);
    void loadAll();
  }, [tenantId, loadCustomizations, loadAll]);

  const defaultSession = customizations.school_preferences.default_attendance_session || "MORNING";
  const currentYear = years.find((y) => y.is_current) || years[0];
  const currentTermForYear = (yearId: string) =>
    terms.find((t) => t.year_id === yearId && t.is_current) || terms.find((t) => t.year_id === yearId);

  const openCreateRegister = () => {
    setEditingRegister(null);
    const today = new Date().toISOString().split("T")[0];
    const yearId = currentYear?.year_id || "";
    const term = currentTermForYear(yearId);
    setRegisterForm({
      class_group_id: classGroups[0]?.class_group_id || "",
      academic_year_id: yearId,
      term_id: term?.term_id || "",
      register_date: today,
      session_type: defaultSession,
    });
    setRegisterModalOpen(true);
  };

  const openEditRegister = (reg: any) => {
    setEditingRegister(reg);
    setRegisterForm({
      class_group_id: reg.class_group_id,
      academic_year_id: reg.academic_year_id,
      term_id: reg.term_id,
      register_date: reg.register_date,
      session_type: reg.session_type,
    });
    setRegisterModalOpen(true);
  };

  const handleSaveRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !editingRegister &&
      (!registerForm.class_group_id ||
        !registerForm.academic_year_id ||
        !registerForm.term_id ||
        !registerForm.register_date)
    ) {
      toast("Select the class group, academic year, term, and date.", { type: "error" });
      return;
    }
    setSavingRegister(true);
    try {
      if (editingRegister) {
        await api.patch(`/attendance/registers/${editingRegister.register_id}`, {
          session_type: registerForm.session_type,
        });
        toast(`Session updated to ${registerForm.session_type.toLowerCase()}.`, {
          title: "Register updated",
          type: "success",
        });
      } else {
        await api.post("/attendance/registers", {
          class_group_id: registerForm.class_group_id,
          academic_year_id: registerForm.academic_year_id,
          term_id: registerForm.term_id,
          register_date: registerForm.register_date,
          session_type: registerForm.session_type,
        });
        toast("Teachers assigned to this class can now mark learners Present, Absent, or Late.", {
          title: "Register opened",
          type: "success",
        });
      }
      setRegisterModalOpen(false);
      setEditingRegister(null);
      const rRes = await api.get("/attendance/registers");
      setRegisters(Array.isArray(rRes.data) ? rRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save register.", { type: "error" });
    } finally {
      setSavingRegister(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!actionIntent) return;
    setActionBusy(true);
    try {
      if (actionIntent.kind === "delete") {
        await api.delete(`/attendance/registers/${actionIntent.register.register_id}`);
        toast("The register and its marks have been permanently removed.", {
          title: "Register deleted",
          type: "success",
        });
      } else {
        await api.patch(`/attendance/registers/${actionIntent.register.register_id}`, {
          status: "CLOSED",
        });
        toast("The register is now locked against further edits.", {
          title: "Register closed",
          type: "success",
        });
      }
      setActionIntent(null);
      const rRes = await api.get("/attendance/registers");
      setRegisters(Array.isArray(rRes.data) ? rRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Action failed.", { type: "error" });
    } finally {
      setActionBusy(false);
    }
  };

  const classGroupLabel = (cg: ClassGroup) => `${cg.year_label} — ${cg.grade_label} ${cg.stream_name}`;
  const classNameForId = (id: string) => {
    const cg = classGroups.find((c) => c.class_group_id === id);
    return cg ? classGroupLabel(cg) : id;
  };
  const termLabel = (termId: string) => terms.find((t) => t.term_id === termId)?.term_label || termId;

  const presentCount = marks.filter((m) => String(m.status).toUpperCase() === "PRESENT").length;
  const absentCount = marks.filter((m) => String(m.status).toUpperCase() === "ABSENT").length;
  const termsForFormYear = terms.filter(
    (t) => !registerForm.academic_year_id || t.year_id === registerForm.academic_year_id,
  );

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">Attendance Registers</h1>
            <p className="text-body">
              Open daily roll-call sheets per class or close completed registers. Default session is set to{" "}
              <span className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{defaultSession.toLowerCase()}</span> in School Settings.
            </p>
          </div>
          <Button variant="primary" onClick={openCreateRegister}>
            Open Register
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="card p-5">
            <h3 className="text-caption uppercase tracking-wide mb-2">Total Registers</h3>
            <p className="text-3xl font-bold tabular-nums text-brand-800">{registers.length}</p>
          </div>
          <div className="card p-5">
            <h3 className="text-caption uppercase tracking-wide mb-2">Present Marks</h3>
            <p className="text-3xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{presentCount}</p>
          </div>
          <div className="card p-5">
            <h3 className="text-caption uppercase tracking-wide mb-2">Absent Marks</h3>
            <p className="text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">{absentCount}</p>
          </div>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <DataTable
            data={registers}
            emptyMessage="No attendance registers opened yet."
            columns={[
              { key: "register_date", header: "Date", render: (r) => fmt(r.register_date) },
              { key: "class_group_id", header: "Class", render: (r) => classNameForId(r.class_group_id) },
              {
                key: "session_type",
                header: "Session",
                render: (r) => formatStatus(r.session_type),
              },
              { key: "term_id", header: "Term", render: (r) => termLabel(r.term_id) },
              {
                key: "status",
                header: "Status",
                render: (r) => (
                  <Badge variant={r.status === "OPEN" ? "success" : "default"}>{formatStatus(r.status)}</Badge>
                ),
              },
              {
                key: "actions",
                header: "Actions",
                render: (r) => (
                  <div className="flex gap-2">
                    {r.status === "OPEN" && (
                      <button
                        type="button"
                        className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                        onClick={() => setActionIntent({ kind: "close", register: r })}
                      >
                        Close
                      </button>
                    )}
                    <button
                      type="button"
                      className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                      onClick={() => openEditRegister(r)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="px-2 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                      onClick={() => setActionIntent({ kind: "delete", register: r })}
                    >
                      Delete
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}

        <div className="space-y-3 pt-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Recent Roll-Call Marks</h2>
          {marks.length > 0 ? (
            <DataTable
              data={marks.slice(0, 100)}
              emptyMessage="No marks recorded"
              columns={[
                { key: "learner", header: "Learner", render: (r) => r.learner || r.learner_id },
                {
                  key: "class_name",
                  header: "Class",
                  render: (r) => r.class_name || r.class_group_id || "—",
                },
                {
                  key: "session_type",
                  header: "Session",
                  render: (r) => formatStatus(r.session_type),
                },
                {
                  key: "status",
                  header: "Status",
                  render: (r) => (
                    <Badge
                      variant={
                        String(r.status).toUpperCase() === "PRESENT"
                          ? "success"
                          : String(r.status).toUpperCase() === "ABSENT"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {formatStatus(r.status)}
                    </Badge>
                  ),
                },
                { key: "marked_at", header: "Marked", render: (r) => fmt(r.marked_at) },
              ]}
            />
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No marks recorded yet. Class teachers mark learners from the Teacher Roll-Call view.
            </p>
          )}
        </div>

        {/* Register Modal */}
        <Dialog
          open={registerModalOpen}
          onClose={() => {
            setRegisterModalOpen(false);
            setEditingRegister(null);
          }}
          title={editingRegister ? "Edit Register Session" : "Open Attendance Register"}
          className="max-w-md"
        >
          <form onSubmit={handleSaveRegister} className="space-y-4">
            {editingRegister ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 space-y-1">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Class:</span>{" "}
                  {classNameForId(editingRegister.class_group_id)}
                </div>
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Date:</span>{" "}
                  {fmt(editingRegister.register_date)} · {termLabel(editingRegister.term_id)}
                </div>
              </div>
            ) : (
              <>
                <FormField label="Class Group" required>
                  <select
                    required
                    className="input-field"
                    value={registerForm.class_group_id}
                    onChange={(e) => setRegisterForm({ ...registerForm, class_group_id: e.target.value })}
                  >
                    <option value="">Select class group…</option>
                    {classGroups.map((cg) => (
                      <option key={cg.class_group_id} value={cg.class_group_id}>
                        {classGroupLabel(cg)}
                      </option>
                    ))}
                  </select>
                </FormField>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="Academic Year" required>
                    <select
                      required
                      className="input-field"
                      value={registerForm.academic_year_id}
                      onChange={(e) => {
                        const nextYear = e.target.value;
                        const nextTerm = currentTermForYear(nextYear);
                        setRegisterForm({
                          ...registerForm,
                          academic_year_id: nextYear,
                          term_id: nextTerm?.term_id || "",
                        });
                      }}
                    >
                      <option value="">Select year…</option>
                      {years.map((y) => (
                        <option key={y.year_id} value={y.year_id}>
                          {y.year_label} {y.is_current ? "(current)" : ""}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Term" required>
                    <select
                      required
                      className="input-field"
                      value={registerForm.term_id}
                      onChange={(e) => setRegisterForm({ ...registerForm, term_id: e.target.value })}
                    >
                      <option value="">Select term…</option>
                      {termsForFormYear.map((t) => (
                        <option key={t.term_id} value={t.term_id}>
                          {t.term_label}
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <FormField label="Register Date" required>
                  <Input
                    type="date"
                    required
                    value={registerForm.register_date}
                    onChange={(e) => setRegisterForm({ ...registerForm, register_date: e.target.value })}
                  />
                </FormField>
              </>
            )}

            <FormField
              label="Session Type"
              helper="Prefilled from your School Settings daily default."
            >
              <select
                className="input-field"
                value={registerForm.session_type}
                onChange={(e) => setRegisterForm({ ...registerForm, session_type: e.target.value })}
              >
                <option value="MORNING">Morning</option>
                <option value="AFTERNOON">Afternoon</option>
                <option value="EVENING">Evening (Boarding prep)</option>
              </select>
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setRegisterModalOpen(false);
                  setEditingRegister(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingRegister}>
                {editingRegister ? "Update Session" : "Open Register"}
              </Button>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={actionIntent !== null}
          onClose={() => setActionIntent(null)}
          onConfirm={handleConfirmAction}
          loading={actionBusy}
          variant={actionIntent?.kind === "delete" ? "danger" : "warning"}
          title={
            actionIntent?.kind === "delete"
              ? "Delete this attendance register?"
              : "Close this attendance register?"
          }
          description={
            actionIntent
              ? `${classNameForId(actionIntent.register.class_group_id)} — ${fmt(actionIntent.register.register_date)} (${String(actionIntent.register.session_type || "").toLowerCase()}).`
              : ""
          }
          consequence={
            actionIntent?.kind === "delete"
              ? "Every learner attendance mark inside this register will be permanently erased."
              : "Teachers will no longer be able to add or alter marks for this session once closed."
          }
          confirmLabel={actionIntent?.kind === "delete" ? "Delete Register" : "Close Register"}
        />
      </div>
    </ErrorBoundary>
  );
}
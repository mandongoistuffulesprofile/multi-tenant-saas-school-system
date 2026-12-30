import { useState, useEffect, useCallback } from "react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";

type Stream = { stream_id: string; stream_name: string; created_at: string };
type Grade = { grade_id: string; grade_label: string; level_band: string; lessons_per_week: number };
type Year = { year_id: string; year_label: string; is_current: boolean };
type ClassGroup = {
  class_group_id: string;
  year_id: string;
  year_label: string;
  grade_id: string;
  grade_label: string;
  stream_id: string;
  stream_name: string;
  class_teacher_id: string;
  class_teacher_name: string;
  learner_count: number;
  created_at: string;
};
type Staff = {
  membership_id: string;
  first_name?: string;
  last_name?: string;
  email: string;
  phone_number: string;
  role: string;
};
type Subject = { area_id: string; code: string; name: string };
type TeachingAssignment = {
  assignment_id: string;
  staff_membership_id: string;
  teacher_name: string;
  class_group_id: string;
  class_label: string;
  subject_id: string;
  subject_name: string;
  academic_year_id: string;
  created_at: string;
};

type DeleteIntent =
  | { kind: "stream"; item: Stream }
  | { kind: "classgroup"; item: ClassGroup }
  | { kind: "assignment"; item: TeachingAssignment };

export default function StructurePage() {
  const [activeTab, setActiveTab] = useState<"streams" | "classgroups" | "assignments" | "rollover">("streams");
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  // Streams
  const [streams, setStreams] = useState<Stream[]>([]);
  const [streamModalOpen, setStreamModalOpen] = useState(false);
  const [editingStream, setEditingStream] = useState<Stream | null>(null);
  const [streamForm, setStreamForm] = useState({ stream_name: "" });
  const [savingStream, setSavingStream] = useState(false);

  // Class Groups
  const [classGroups, setClassGroups] = useState<ClassGroup[]>([]);
  const [years, setYears] = useState<Year[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [cgModalOpen, setCgModalOpen] = useState(false);
  const [editingCG, setEditingCG] = useState<ClassGroup | null>(null);
  const [cgForm, setCgForm] = useState({ year_id: "", grade_id: "", stream_id: "", class_teacher_id: "" });
  const [staff, setStaff] = useState<Staff[]>([]);
  const [savingCG, setSavingCG] = useState(false);

  // Teaching Assignments
  const [assignments, setAssignments] = useState<TeachingAssignment[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [taModalOpen, setTaModalOpen] = useState(false);
  const [taForm, setTaForm] = useState({ staff_membership_id: "", class_group_id: "", subject_id: "", academic_year_id: "" });
  const [savingTA, setSavingTA] = useState(false);

  // Rollover
  const [rolloverFromYear, setRolloverFromYear] = useState("");
  const [rolloverToYear, setRolloverToYear] = useState("");
  const [rolloverGrades, setRolloverGrades] = useState<string[]>([]);
  const [rollingOver, setRollingOver] = useState(false);

  // Confirmation
  const [deleteIntent, setDeleteIntent] = useState<DeleteIntent | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, yRes, gRes, stRes, cgRes, taRes, subRes] = await Promise.all([
        api.get("/structure/streams"),
        api.get("/calendar/years"),
        api.get("/structure/grades"),
        api.get("/staff"),
        api.get("/structure/class-groups"),
        api.get("/structure/teaching-assignments"),
        api.get("/curriculum/areas"),
      ]);
      setStreams(Array.isArray(sRes.data) ? sRes.data : []);
      setYears(Array.isArray(yRes.data) ? yRes.data : []);
      setGrades(Array.isArray(gRes.data) ? gRes.data : []);
      setStaff(Array.isArray(stRes.data) ? stRes.data : []);
      setClassGroups(Array.isArray(cgRes.data) ? cgRes.data : []);
      setAssignments(Array.isArray(taRes.data) ? taRes.data : []);
      setSubjects(
        Array.isArray(subRes.data)
          ? subRes.data.map((a: any) => ({ area_id: a.area_id, code: a.code, name: a.name }))
          : [],
      );
    } catch {
      toast("Could not load school structure data. Please refresh or retry.", {
        title: "Load failed",
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const currentYear = years.find((y) => y.is_current) || years[0];
  const teacherOptions = staff.filter((s) => s.role === "TEACHER" || s.role === "HEAD" || s.role === "DEPUTY");
  const staffDisplayName = (s: Staff) => {
    const full = `${s.first_name || ""} ${s.last_name || ""}`.trim();
    return full ? `${full} (${s.role})` : `${s.email || s.phone_number} (${s.role})`;
  };
  const yearLabelFor = (yearId: string) => years.find((y) => y.year_id === yearId)?.year_label || yearId;

  // ---- Streams ----
  const openCreateStream = () => {
    setEditingStream(null);
    setStreamForm({ stream_name: "" });
    setStreamModalOpen(true);
  };
  const openEditStream = (s: Stream) => {
    setEditingStream(s);
    setStreamForm({ stream_name: s.stream_name });
    setStreamModalOpen(true);
  };

  const handleSaveStream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!streamForm.stream_name.trim()) {
      toast("Enter a stream name (for example East, West, or Red).", { type: "error" });
      return;
    }
    setSavingStream(true);
    try {
      if (editingStream) {
        await api.patch(`/structure/streams/${editingStream.stream_id}`, {
          stream_name: streamForm.stream_name.trim(),
        });
        toast(`Renamed stream to ${streamForm.stream_name.trim()}.`, { title: "Stream updated", type: "success" });
      } else {
        await api.post("/structure/streams", { stream_name: streamForm.stream_name.trim() });
        toast(`Created stream "${streamForm.stream_name.trim()}". You can now pair it with grades under Class Groups.`, {
          title: "Stream added",
          type: "success",
        });
      }
      setStreamModalOpen(false);
      setEditingStream(null);
      setStreamForm({ stream_name: "" });
      const sRes = await api.get("/structure/streams");
      setStreams(Array.isArray(sRes.data) ? sRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save stream.", { type: "error" });
    } finally {
      setSavingStream(false);
    }
  };

  // ---- Class Groups ----
  const openCreateCG = () => {
    setEditingCG(null);
    setCgForm({
      year_id: currentYear?.year_id || "",
      grade_id: "",
      stream_id: "",
      class_teacher_id: "",
    });
    setCgModalOpen(true);
  };
  const openEditCG = (cg: ClassGroup) => {
    setEditingCG(cg);
    setCgForm({
      year_id: cg.year_id,
      grade_id: cg.grade_id,
      stream_id: cg.stream_id,
      class_teacher_id: cg.class_teacher_id || "",
    });
    setCgModalOpen(true);
  };

  const handleSaveCG = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cgForm.year_id || !cgForm.grade_id || !cgForm.stream_id) {
      toast("Select the academic year, grade, and stream.", { type: "error" });
      return;
    }
    setSavingCG(true);
    try {
      if (editingCG) {
        await api.patch(`/structure/class-groups/${editingCG.class_group_id}`, {
          class_teacher_id: cgForm.class_teacher_id || undefined,
        });
        toast(`Updated class teacher for ${editingCG.grade_label} ${editingCG.stream_name}.`, {
          title: "Class teacher updated",
          type: "success",
        });
      } else {
        await api.post("/structure/class-groups", {
          year_id: cgForm.year_id,
          grade_id: cgForm.grade_id,
          stream_id: cgForm.stream_id,
          class_teacher_id: cgForm.class_teacher_id || undefined,
        });
        toast("Class group created and ready for learner placement and attendance registers.", {
          title: "Class group created",
          type: "success",
        });
      }
      setCgModalOpen(false);
      setEditingCG(null);
      setCgForm({ year_id: "", grade_id: "", stream_id: "", class_teacher_id: "" });
      const cgRes = await api.get("/structure/class-groups");
      setClassGroups(Array.isArray(cgRes.data) ? cgRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save class group.", { type: "error" });
    } finally {
      setSavingCG(false);
    }
  };

  // ---- Teaching Assignments ----
  const openCreateTA = () => {
    setTaForm({
      staff_membership_id: "",
      class_group_id: "",
      subject_id: "",
      academic_year_id: currentYear?.year_id || "",
    });
    setTaModalOpen(true);
  };

  const handleSaveTA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taForm.staff_membership_id || !taForm.class_group_id || !taForm.subject_id || !taForm.academic_year_id) {
      toast("Select teacher, class group, learning area, and academic year.", { type: "error" });
      return;
    }
    setSavingTA(true);
    try {
      await api.post("/structure/teaching-assignments", taForm);
      toast("The assigned teacher can now enter CBC marks and download markbooks for this class.", {
        title: "Teaching assignment created",
        type: "success",
      });
      setTaModalOpen(false);
      setTaForm({ staff_membership_id: "", class_group_id: "", subject_id: "", academic_year_id: "" });
      const taRes = await api.get("/structure/teaching-assignments");
      setAssignments(Array.isArray(taRes.data) ? taRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create assignment.", { type: "error" });
    } finally {
      setSavingTA(false);
    }
  };

  // ---- Unified Delete Confirmation ----
  const handleConfirmDelete = async () => {
    if (!deleteIntent) return;
    setDeleting(true);
    try {
      if (deleteIntent.kind === "stream") {
        await api.delete(`/structure/streams/${deleteIntent.item.stream_id}`);
        toast(`Removed stream "${deleteIntent.item.stream_name}".`, { title: "Stream deleted", type: "success" });
        const sRes = await api.get("/structure/streams");
        setStreams(Array.isArray(sRes.data) ? sRes.data : []);
      } else if (deleteIntent.kind === "classgroup") {
        await api.delete(`/structure/class-groups/${deleteIntent.item.class_group_id}`);
        toast(`Removed ${deleteIntent.item.grade_label} ${deleteIntent.item.stream_name}.`, {
          title: "Class group deleted",
          type: "success",
        });
        const cgRes = await api.get("/structure/class-groups");
        setClassGroups(Array.isArray(cgRes.data) ? cgRes.data : []);
      } else {
        await api.delete(`/structure/teaching-assignments/${deleteIntent.item.assignment_id}`);
        toast(`Unassigned ${deleteIntent.item.teacher_name} from ${deleteIntent.item.subject_name}.`, {
          title: "Assignment deleted",
          type: "success",
        });
        const taRes = await api.get("/structure/teaching-assignments");
        setAssignments(Array.isArray(taRes.data) ? taRes.data : []);
      }
      setDeleteIntent(null);
    } catch (err: any) {
      toast(err.response?.data?.message || "Cannot delete this record because it is already referenced.", {
        title: "Delete blocked",
        type: "error",
      });
    } finally {
      setDeleting(false);
    }
  };

  // ---- Rollover ----
  const handleRollover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rolloverFromYear || !rolloverToYear) {
      toast("Select both the source year and target year.", { type: "error" });
      return;
    }
    if (rolloverFromYear === rolloverToYear) {
      toast("Source and target academic years must differ.", { type: "error" });
      return;
    }
    setRollingOver(true);
    try {
      const res = await api.post("/structure/class-groups/rollover", {
        from_year_id: rolloverFromYear,
        to_year_id: rolloverToYear,
        grade_ids: rolloverGrades.length ? rolloverGrades : undefined,
      });
      toast(`Copied ${res.data.copied} class group(s) into ${yearLabelFor(rolloverToYear)}.`, {
        title: "Year rollover complete",
        type: "success",
      });
      setRolloverFromYear("");
      setRolloverToYear("");
      setRolloverGrades([]);
      const cgRes = await api.get("/structure/class-groups");
      setClassGroups(Array.isArray(cgRes.data) ? cgRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Rollover failed.", { type: "error" });
    } finally {
      setRollingOver(false);
    }
  };

  const handleDryRun = async () => {
    if (!rolloverFromYear || !rolloverToYear) {
      toast("Select both source and target years to preview.", { type: "error" });
      return;
    }
    try {
      const res = await api.post("/structure/class-groups/rollover?dry_run=true", {
        from_year_id: rolloverFromYear,
        to_year_id: rolloverToYear,
        grade_ids: rolloverGrades.length ? rolloverGrades : undefined,
      });
      toast(`${res.data.count} class group(s) match this rollover and would be copied. No changes saved yet.`, {
        title: "Rollover preview",
        type: "info",
      });
    } catch (err: any) {
      toast(err.response?.data?.message || "Dry run failed.", { type: "error" });
    }
  };

  const toggleRolloverGrade = (gradeId: string) => {
    setRolloverGrades((prev) => (prev.includes(gradeId) ? prev.filter((id) => id !== gradeId) : [...prev, gradeId]));
  };

  const confirmDialogConfig = deleteIntent
    ? deleteIntent.kind === "stream"
      ? {
          title: `Delete stream "${deleteIntent.item.stream_name}"?`,
          description: "You are removing this stream label from your school structure.",
          consequence:
            "Streams already linked to an active class group cannot be deleted until those class groups are removed first.",
        }
      : deleteIntent.kind === "classgroup"
        ? {
            title: `Delete ${deleteIntent.item.grade_label} ${deleteIntent.item.stream_name} (${deleteIntent.item.year_label})?`,
            description: "This removes the class group slot from the academic year.",
            consequence:
              "Any enrolled learners, attendance registers, or teaching assignments linked to this class will block deletion.",
          }
        : {
            title: "Remove teaching assignment?",
            description: `Unassign ${deleteIntent.item.teacher_name} from ${deleteIntent.item.subject_name} (${deleteIntent.item.class_label}).`,
            consequence:
              "The teacher will immediately stop seeing this subject in their class markbook and weekly load panel.",
          }
    : null;

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div>
          <h1 className="text-display">School Structure</h1>
          <p className="text-body">
            Define streams, pair grades into class groups with class teachers, assign learning areas, and roll classes into the next year.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600" role="tablist">
          {[
            { id: "streams", label: "Streams" },
            { id: "classgroups", label: "Class Groups" },
            { id: "assignments", label: "Teaching Assignments" },
            { id: "rollover", label: "Year Rollover" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition ${
                activeTab === tab.id
                  ? "border-brand-800 text-brand-800"
                  : "border-transparent text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "streams" && (
          <section className="space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Streams</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Labels used to split large grades (e.g. East, West, North, Red).</p>
              </div>
              <Button variant="primary" onClick={openCreateStream}>
                Add Stream
              </Button>
            </div>
            {loading ? (
              <Skeleton rows={5} columns={3} />
            ) : (
              <DataTable
                data={streams}
                emptyMessage="No streams configured yet. Add a stream like East or West."
                columns={[
                  { key: "stream_name", header: "Stream Name" },
                  {
                    key: "created_at",
                    header: "Created",
                    render: (r) => (r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"),
                  },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) => (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="px-2.5 py-1 text-sm font-medium text-brand-800 hover:underline"
                          onClick={() => openEditStream(r)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="px-2.5 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                          onClick={() => setDeleteIntent({ kind: "stream", item: r })}
                        >
                          Delete
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </section>
        )}

        {activeTab === "classgroups" && (
          <section className="space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Class Groups</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Active Grade + Stream rooms for each academic year.</p>
              </div>
              <Button variant="primary" onClick={openCreateCG}>
                Add Class Group
              </Button>
            </div>
            {loading ? (
              <Skeleton rows={5} columns={6} />
            ) : (
              <DataTable
                data={classGroups}
                emptyMessage="No class groups configured yet."
                columns={[
                  { key: "year_label", header: "Year" },
                  { key: "grade_label", header: "Grade" },
                  { key: "stream_name", header: "Stream" },
                  { key: "class_teacher_name", header: "Class Teacher", render: (r) => r.class_teacher_name || "Unassigned" },
                  {
                    key: "learner_count",
                    header: "Learners",
                    render: (r) => <span className="tabular-nums font-medium">{r.learner_count ?? 0}</span>,
                  },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) => (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="px-2.5 py-1 text-sm font-medium text-brand-800 hover:underline"
                          onClick={() => openEditCG(r)}
                        >
                          Edit Teacher
                        </button>
                        <button
                          type="button"
                          className="px-2.5 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                          onClick={() => setDeleteIntent({ kind: "classgroup", item: r })}
                        >
                          Delete
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </section>
        )}

        {activeTab === "assignments" && (
          <section className="space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Teaching Assignments</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Link teachers to learning areas per class. You can also bulk-allocate an entire class on the Teaching Allocation page.
                </p>
              </div>
              <Button variant="primary" onClick={openCreateTA}>
                Add Assignment
              </Button>
            </div>
            {loading ? (
              <Skeleton rows={5} columns={5} />
            ) : (
              <DataTable
                data={assignments}
                emptyMessage="No teaching assignments yet."
                columns={[
                  { key: "teacher_name", header: "Teacher" },
                  { key: "class_label", header: "Class" },
                  { key: "subject_name", header: "Learning Area", render: (r) => r.subject_name || r.subject_id },
                  {
                    key: "academic_year_id",
                    header: "Academic Year",
                    render: (r) => <Badge variant="default">{yearLabelFor(r.academic_year_id)}</Badge>,
                  },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) => (
                      <button
                        type="button"
                        className="px-2.5 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                        onClick={() => setDeleteIntent({ kind: "assignment", item: r })}
                      >
                        Remove
                      </button>
                    ),
                  },
                ]}
              />
            )}
          </section>
        )}

        {activeTab === "rollover" && (
          <section className="max-w-xl space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Year Rollover</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">
                Copy class groups and their class teacher assignments from one academic year into the next. Learner promotions are handled separately so dropouts or transfers are not carried forward blindly.
              </p>
            </div>
            <form onSubmit={handleRollover} className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="From Year" required>
                  <select
                    className="input-field"
                    value={rolloverFromYear}
                    onChange={(e) => setRolloverFromYear(e.target.value)}
                    required
                  >
                    <option value="">Select source year…</option>
                    {years.map((y) => (
                      <option key={y.year_id} value={y.year_id}>
                        {y.year_label} {y.is_current ? "(current)" : ""}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="To Year" required>
                  <select
                    className="input-field"
                    value={rolloverToYear}
                    onChange={(e) => setRolloverToYear(e.target.value)}
                    required
                  >
                    <option value="">Select target year…</option>
                    {years.map((y) => (
                      <option key={y.year_id} value={y.year_id}>
                        {y.year_label} {y.is_current ? "(current)" : ""}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="label">Limit to specific grades (optional)</span>
                  {rolloverGrades.length > 0 && (
                    <button
                      type="button"
                      className="text-xs font-medium text-brand-800 hover:underline"
                      onClick={() => setRolloverGrades([])}
                    >
                      Clear ({rolloverGrades.length})
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-3 bg-slate-50 dark:bg-slate-900/50">
                  {grades.map((g) => (
                    <label key={g.grade_id} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rolloverGrades.includes(g.grade_id)}
                        onChange={() => toggleRolloverGrade(g.grade_id)}
                        className="rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-700"
                      />
                      <span>{g.grade_label}</span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Leave all unchecked to copy every grade's class groups.</p>
              </div>
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
                <Button type="button" variant="secondary" onClick={handleDryRun} disabled={rollingOver}>
                  Preview Count (Dry Run)
                </Button>
                <Button type="submit" variant="primary" loading={rollingOver}>
                  Run Year Rollover
                </Button>
              </div>
            </form>
          </section>
        )}

        {/* Stream Modal */}
        <Dialog
          open={streamModalOpen}
          onClose={() => {
            setStreamModalOpen(false);
            setEditingStream(null);
            setStreamForm({ stream_name: "" });
          }}
          title={editingStream ? "Edit Stream" : "Add Stream"}
          className="max-w-md"
        >
          <form onSubmit={handleSaveStream} className="space-y-4">
            <FormField
              label={
                <span className="inline-flex items-center gap-1">
                  Stream Name
                  <HelpTip text="Short label such as East, West, North, Red, or Blue." />
                </span>
              }
              required
              helper="Appears alongside each grade (e.g. Grade 4 East)."
            >
              <Input
                required
                placeholder="e.g. East"
                value={streamForm.stream_name}
                onChange={(e) => setStreamForm({ ...streamForm, stream_name: e.target.value })}
              />
            </FormField>
            <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setStreamModalOpen(false);
                  setEditingStream(null);
                  setStreamForm({ stream_name: "" });
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingStream}>
                {editingStream ? "Update Stream" : "Create Stream"}
              </Button>
            </div>
          </form>
        </Dialog>

        {/* Class Group Modal */}
        <Dialog
          open={cgModalOpen}
          onClose={() => {
            setCgModalOpen(false);
            setEditingCG(null);
            setCgForm({ year_id: "", grade_id: "", stream_id: "", class_teacher_id: "" });
          }}
          title={editingCG ? `Assign Class Teacher · ${editingCG.grade_label} ${editingCG.stream_name}` : "Add Class Group"}
          className="max-w-md"
        >
          <form onSubmit={handleSaveCG} className="space-y-4">
            {!editingCG && (
              <>
                <FormField label="Academic Year" required>
                  <select
                    required
                    className="input-field"
                    value={cgForm.year_id}
                    onChange={(e) => setCgForm({ ...cgForm, year_id: e.target.value })}
                  >
                    <option value="">Select year…</option>
                    {years.map((y) => (
                      <option key={y.year_id} value={y.year_id}>
                        {y.year_label} {y.is_current ? "(current)" : ""}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Grade" required>
                  <select
                    required
                    className="input-field"
                    value={cgForm.grade_id}
                    onChange={(e) => setCgForm({ ...cgForm, grade_id: e.target.value })}
                  >
                    <option value="">Select grade…</option>
                    {grades.map((g) => (
                      <option key={g.grade_id} value={g.grade_id}>
                        {g.grade_label}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Stream" required>
                  <select
                    required
                    className="input-field"
                    value={cgForm.stream_id}
                    onChange={(e) => setCgForm({ ...cgForm, stream_id: e.target.value })}
                  >
                    <option value="">Select stream…</option>
                    {streams.map((s) => (
                      <option key={s.stream_id} value={s.stream_id}>
                        {s.stream_name}
                      </option>
                    ))}
                  </select>
                </FormField>
              </>
            )}
            <FormField
              label="Class Teacher"
              helper="Class teachers see this room first when taking daily roll call and compiling end-of-term comments."
            >
              <select
                className="input-field"
                value={cgForm.class_teacher_id}
                onChange={(e) => setCgForm({ ...cgForm, class_teacher_id: e.target.value })}
              >
                <option value="">No class teacher assigned yet</option>
                {teacherOptions.map((s) => (
                  <option key={s.membership_id} value={s.membership_id}>
                    {staffDisplayName(s)}
                  </option>
                ))}
              </select>
            </FormField>
            <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setCgModalOpen(false);
                  setEditingCG(null);
                  setCgForm({ year_id: "", grade_id: "", stream_id: "", class_teacher_id: "" });
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingCG}>
                {editingCG ? "Update Teacher" : "Create Class Group"}
              </Button>
            </div>
          </form>
        </Dialog>

        {/* Teaching Assignment Modal */}
        <Dialog
          open={taModalOpen}
          onClose={() => {
            setTaModalOpen(false);
            setTaForm({ staff_membership_id: "", class_group_id: "", subject_id: "", academic_year_id: "" });
          }}
          title="Add Teaching Assignment"
          className="max-w-md"
        >
          <form onSubmit={handleSaveTA} className="space-y-4">
            <FormField label="Teacher" required>
              <select
                required
                className="input-field"
                value={taForm.staff_membership_id}
                onChange={(e) => setTaForm({ ...taForm, staff_membership_id: e.target.value })}
              >
                <option value="">Select teacher…</option>
                {teacherOptions.map((s) => (
                  <option key={s.membership_id} value={s.membership_id}>
                    {staffDisplayName(s)}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Class Group" required>
              <select
                required
                className="input-field"
                value={taForm.class_group_id}
                onChange={(e) => setTaForm({ ...taForm, class_group_id: e.target.value })}
              >
                <option value="">Select class…</option>
                {classGroups.map((cg) => (
                  <option key={cg.class_group_id} value={cg.class_group_id}>
                    {cg.year_label} — {cg.grade_label} {cg.stream_name}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Learning Area / Subject" required>
              <select
                required
                className="input-field"
                value={taForm.subject_id}
                onChange={(e) => setTaForm({ ...taForm, subject_id: e.target.value })}
              >
                <option value="">Select learning area…</option>
                {subjects.map((s) => (
                  <option key={s.area_id} value={s.area_id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Academic Year" required>
              <select
                required
                className="input-field"
                value={taForm.academic_year_id}
                onChange={(e) => setTaForm({ ...taForm, academic_year_id: e.target.value })}
              >
                <option value="">Select year…</option>
                {years.map((y) => (
                  <option key={y.year_id} value={y.year_id}>
                    {y.year_label} {y.is_current ? "(current)" : ""}
                  </option>
                ))}
              </select>
            </FormField>
            <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setTaModalOpen(false);
                  setTaForm({ staff_membership_id: "", class_group_id: "", subject_id: "", academic_year_id: "" });
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingTA}>
                Create Assignment
              </Button>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={deleteIntent !== null}
          onClose={() => setDeleteIntent(null)}
          onConfirm={handleConfirmDelete}
          loading={deleting}
          variant="danger"
          title={confirmDialogConfig?.title || "Delete item?"}
          description={confirmDialogConfig?.description || ""}
          consequence={confirmDialogConfig?.consequence}
          confirmLabel="Delete"
        />
      </div>
    </ErrorBoundary>
  );
}
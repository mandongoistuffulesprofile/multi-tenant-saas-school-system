import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import Card from "../atoms/Card";
import Badge from "../atoms/Badge";
import Button from "../atoms/Button";
import Dialog from "../dialog/Dialog";
import { useToast } from "../toast/ToastProvider";
import type { AbsencePlan, StaffLoadRow, SubstitutionRow, TimetableSlot } from "../../lib/types";

const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const TEACHING_ROLES = ["TEACHER", "HEAD", "DEPUTY", "SCHOOL_ADMIN"];

interface ClassGroupRow {
  class_group_id: string;
  year_id: string;
  year_label: string;
  grade_label: string;
  stream_name: string;
}

interface SubjectArea {
  area_id: string;
  code: string;
  name: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function displayName(row: StaffLoadRow): string {
  return row.name?.trim() || "Unnamed teacher";
}

function classLabel(group: ClassGroupRow): string {
  const label = `${group.grade_label || ""} ${group.stream_name || ""}`.trim();
  return label || group.class_group_id;
}

/** Percent of the weekly lesson cap used, for the load bar. */
function loadPercent(row: StaffLoadRow): number {
  if (!row.lesson_cap) return 0;
  return Math.min(100, Math.round((row.lessons_per_week / row.lesson_cap) * 100));
}

export default function StaffLoadPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<StaffLoadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [edits, setEdits] = useState<Record<string, { status: string; cap: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const [date, setDate] = useState(today());
  const [register, setRegister] = useState<SubstitutionRow[]>([]);

  // Timetable: lessons are what the cap is counted from, so the register owns
  // the form that creates them rather than hiding it behind POST /staff/timetable.
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [classGroups, setClassGroups] = useState<ClassGroupRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectArea[]>([]);
  const [lesson, setLesson] = useState({
    staff_membership_id: "",
    class_group_id: "",
    subject_id: "",
    day_of_week: 1,
    period_number: 1,
    room: "",
  });
  const [conflict, setConflict] = useState<string | null>(null);
  const [savingLesson, setSavingLesson] = useState(false);

  const [absenceOpen, setAbsenceOpen] = useState(false);
  const [absence, setAbsence] = useState({ staff_membership_id: "", absence_date: today(), reason: "" });
  const [plan, setPlan] = useState<AbsencePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSlot, setConfirmSlot] = useState<TimetableSlot | null>(null);

  const loadRegister = useCallback(async (day: string) => {
    const res = await api.get<{ substitutions: SubstitutionRow[] }>("/staff/substitutions", { params: { date: day } });
    setRegister(res.data?.substitutions || []);
  }, []);

  const loadLoad = useCallback(async () => {
    const res = await api.get<StaffLoadRow[]>("/staff/load");
    setRows(Array.isArray(res.data) ? res.data : []);
  }, []);

  const loadSlots = useCallback(async () => {
    const res = await api.get<TimetableSlot[]>("/staff/timetable");
    setSlots(Array.isArray(res.data) ? res.data : []);
  }, []);

  useEffect(() => {
    const calls: Promise<unknown>[] = [loadLoad(), loadRegister(date), loadSlots()];
    if (canManage) {
      calls.push(
        api.get<ClassGroupRow[]>("/structure/class-groups").then((res) =>
          setClassGroups(Array.isArray(res.data) ? res.data : []),
        ),
        api.get<SubjectArea[]>("/curriculum/areas").then((res) =>
          setSubjects(Array.isArray(res.data) ? res.data : []),
        ),
      );
    }
    Promise.all(calls)
      .then(() => setLoading(false))
      .catch(() => {
        setFailed(true);
        setLoading(false);
      });
  }, [loadLoad, loadRegister, loadSlots, date, canManage]);

  const editFor = (row: StaffLoadRow) =>
    edits[row.membership_id] ?? { status: row.employment_status, cap: String(row.lesson_cap) };

  const saveEmployment = async (row: StaffLoadRow) => {
    const edit = editFor(row);
    const cap = Number(edit.cap);
    if (!Number.isFinite(cap) || cap < 0) {
      toast("Lesson cap must be a number of 0 or more", { type: "error" });
      return;
    }
    setSavingId(row.membership_id);
    try {
      await api.put(`/staff/${row.membership_id}/employment`, {
        employment_status: edit.status,
        weekly_lesson_cap: cap,
      });
      await loadLoad();
      toast(`Saved ${displayName(row)}`, { type: "success" });
    } catch {
      toast("Could not save the employment details", { type: "error" });
    } finally {
      setSavingId(null);
    }
  };

  const recordAbsence = async () => {
    if (!absence.staff_membership_id) {
      toast("Choose the teacher who is away", { type: "error" });
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<AbsencePlan>("/staff/absences", absence);
      setPlan(res.data);
      setAbsenceOpen(false);
      const count = res.data?.lessons_that_day ?? 0;
      toast(count === 0 ? "Recorded. No lessons that day." : `Recorded. ${count} lesson(s) need cover.`, {
        type: "success",
      });
    } catch {
      toast("Could not record the absence", { type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const assign = async (absenceId: string, slotId: string, candidateId: string) => {
    setBusy(true);
    try {
      const res = await api.post<{ sms_sent: boolean }>("/staff/substitutions", {
        absence_id: absenceId,
        slot_id: slotId,
        covering_membership_id: candidateId,
      });
      toast(res.data?.sms_sent ? "Cover assigned and SMS sent" : "Cover assigned (no SMS could be sent)", {
        type: "success",
      });
      setPlan((current) =>
        current ? { ...current, cover_suggestions: current.cover_suggestions.filter((s) => s.slot.slot_id !== slotId) } : null,
      );
      await Promise.all([loadRegister(absence.absence_date), loadLoad()]);
      setDate(absence.absence_date);
    } catch {
      toast("Could not assign the substitution", { type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const overloaded = rows.filter((r) => r.overloaded);

  const teachers = rows.filter((row) => TEACHING_ROLES.includes((row.role || "").toUpperCase()));
  const teacherName = (membershipId: string) => {
    const row = rows.find((item) => item.membership_id === membershipId);
    return row ? displayName(row) : membershipId;
  };
  const subjectLabel = (subjectId: string) => {
    const area = subjects.find((item) => item.area_id === subjectId);
    return area ? `${area.name}${area.code ? ` (${area.code})` : ""}` : subjectId;
  };

  const selectedClass = classGroups.find((group) => group.class_group_id === lesson.class_group_id) || null;
  const selectedTeacher = rows.find((row) => row.membership_id === lesson.staff_membership_id) || null;
  const teacherLessons = selectedTeacher?.lessons_per_week ?? 0;
  const teacherCap = selectedTeacher?.lesson_cap ?? 0;

  /**
   * Mirrors the two unique constraints on timetable_slots so the clash is named
   * before the request: one class in two places at once, and one teacher in two
   * places at once. The server still enforces both; this only explains it sooner.
   */
  const clashFor = (): string | null => {
    if (!lesson.staff_membership_id || !lesson.class_group_id || !lesson.subject_id) return null;
    const sameTeacher = slots.find(
      (slot) =>
        slot.staff_membership_id === lesson.staff_membership_id &&
        slot.day_of_week === lesson.day_of_week &&
        slot.period_number === lesson.period_number,
    );
    if (sameTeacher) {
      return `${teacherName(lesson.staff_membership_id)} already teaches ${sameTeacher.class_label} in period ${lesson.period_number} on ${DAY_NAMES[lesson.day_of_week]}. A teacher can only be in one lesson per period.`;
    }
    const sameClass = slots.find(
      (slot) =>
        slot.class_group_id === lesson.class_group_id &&
        slot.day_of_week === lesson.day_of_week &&
        slot.period_number === lesson.period_number,
    );
    if (sameClass) {
      return `${selectedClass ? classLabel(selectedClass) : "That class"} already has ${sameClass.subject_id} with ${sameClass.teacher_name} in period ${lesson.period_number} on ${DAY_NAMES[lesson.day_of_week]}. A class can only have one lesson per period.`;
    }
    return null;
  };

  const addLesson = async () => {
    if (!lesson.staff_membership_id || !lesson.class_group_id || !lesson.subject_id) {
      setConflict("Choose the teacher, the class and the subject before adding the lesson.");
      return;
    }
    if (!selectedClass) {
      setConflict("Choose the class this lesson belongs to.");
      return;
    }
    const clash = clashFor();
    if (clash) {
      setConflict(clash);
      return;
    }
    setSavingLesson(true);
    try {
      const res = await api.post<{ lessons_per_week: number; lesson_cap: number; overloaded: boolean }>(
        "/staff/timetable",
        {
          staff_membership_id: lesson.staff_membership_id,
          class_group_id: lesson.class_group_id,
          subject_id: lesson.subject_id,
          academic_year_id: selectedClass.year_id,
          day_of_week: lesson.day_of_week,
          period_number: lesson.period_number,
          room: lesson.room.trim(),
        },
      );
      const result = res.data;
      setConflict(null);
      toast(
        result.overloaded
          ? `Lesson added. ${teacherName(lesson.staff_membership_id)} is now over the cap at ${result.lessons_per_week}/${result.lesson_cap}.`
          : `Lesson added. ${teacherName(lesson.staff_membership_id)} now carries ${result.lessons_per_week}/${result.lesson_cap}.`,
        { type: result.overloaded ? "error" : "success" },
      );
      setLesson({ ...lesson, room: "" });
      await Promise.all([loadSlots(), loadLoad()]);
    } catch (err: any) {
      const message: string | undefined = err?.response?.data?.message;
      if (err?.response?.status === 409) {
        setConflict(
          `${message || "That class or that teacher already has a lesson in this period."} Check the timetable below: a class and a teacher can each only be in one lesson per period. Change the day or the period, or remove the lesson already there.`,
        );
      } else {
        setConflict(message || "Could not add the lesson. Please try again.");
      }
    } finally {
      setSavingLesson(false);
    }
  };

  const removeLesson = async (slot: TimetableSlot) => {
    setBusy(true);
    try {
      await api.delete(`/staff/timetable/${slot.slot_id}`);
      toast("Lesson removed", { type: "success" });
      setConfirmSlot(null);
      await Promise.all([loadSlots(), loadLoad()]);
    } catch (err: any) {
      toast(err?.response?.data?.message || "Could not remove the lesson", { type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const orderedSlots = [...slots].sort(
    (a, b) => a.day_of_week - b.day_of_week || a.period_number - b.period_number,
  );

  return (
    <div className="space-y-6">
      <Card>
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Staff load register</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              TSC and BOM teachers with their weekly lessons against the {rows[0]?.lesson_cap ?? 30}-lesson guide.
            </p>
          </div>
          {overloaded.length > 0 && (
            <Badge variant="danger">{overloaded.length} teacher(s) over the cap</Badge>
          )}
        </div>

        {loading && <p className="text-sm text-slate-500 dark:text-slate-400">Loading the register…</p>}
        {failed && <p className="text-sm text-red-600 dark:text-red-300">Could not load the staff load register.</p>}
        {!loading && !failed && rows.length === 0 && (
          <p className="text-sm text-slate-500 dark:text-slate-400">No teachers yet. Add staff first.</p>
        )}

        {!loading && !failed && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Teacher</th>
                  <th className="py-2 pr-3">Employment</th>
                  <th className="py-2 pr-3">Subjects</th>
                  <th className="py-2 pr-3">Lessons / cap</th>
                  <th className="py-2 pr-3">Status</th>
                  {canManage && <th className="py-2">Adjust</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const edit = editFor(row);
                  return (
                    <tr key={row.membership_id} className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600 align-middle">
                      <td className="py-2 pr-3 font-medium">{displayName(row)}</td>
                      <td className="py-2 pr-3">
                        <Badge variant={row.employment_status === "TSC" ? "success" : "default"}>
                          {row.employment_status}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{(row.subjects || []).join(", ") || "—"}</td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <span className={row.overloaded ? "font-semibold text-red-600 dark:text-red-300" : ""}>
                            {row.lessons_per_week} / {row.lesson_cap}
                          </span>
                          <span className="h-2 w-20 overflow-hidden rounded bg-slate-200 dark:bg-slate-700" aria-hidden>
                            <span
                              className={`block h-full ${row.overloaded ? "bg-red-500" : "bg-emerald-500"}`}
                              style={{ width: `${loadPercent(row)}%` }}
                            />
                          </span>
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        {row.overloaded ? (
                          <Badge variant="danger">Overloaded</Badge>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">{row.spare_lessons} spare</span>
                        )}
                      </td>
                      {canManage && (
                        <td className="py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Employment status for ${displayName(row)}`}
                              className="input-field w-24 py-1"
                              value={edit.status}
                              onChange={(e) =>
                                setEdits({ ...edits, [row.membership_id]: { ...edit, status: e.target.value } })
                              }
                            >
                              <option value="TSC">TSC</option>
                              <option value="BOM">BOM</option>
                            </select>
                            <input
                              aria-label={`Weekly lesson cap for ${displayName(row)}`}
                              type="number"
                              min={0}
                              className="input-field w-20 py-1"
                              value={edit.cap}
                              onChange={(e) =>
                                setEdits({ ...edits, [row.membership_id]: { ...edit, cap: e.target.value } })
                              }
                            />
                            <Button
                              variant="secondary"
                              loading={savingId === row.membership_id}
                              onClick={() => saveEmployment(row)}
                            >
                              Save
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Timetable</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Lessons added here are what the load register counts. A class and a teacher can each
              only be in one lesson per period.
            </p>
          </div>
          {slots.length > 0 && (
            <Badge variant="default">
              {slots.length} lesson{slots.length === 1 ? "" : "s"} on the timetable
            </Badge>
          )}
        </div>

        {canManage && (
          <div className="mb-5 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-4">
            <p className="mb-3 text-sm font-medium">Add a lesson</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label htmlFor="lesson-teacher" className="label">
                  Teacher
                </label>
                <select
                  id="lesson-teacher"
                  className="input-field"
                  value={lesson.staff_membership_id}
                  onChange={(e) => {
                    setConflict(null);
                    setLesson({ ...lesson, staff_membership_id: e.target.value });
                  }}
                >
                  <option value="">Choose a teacher</option>
                  {teachers.map((row) => (
                    <option key={row.membership_id} value={row.membership_id}>
                      {displayName(row)} · {row.role}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lesson-class" className="label">
                  Class
                </label>
                <select
                  id="lesson-class"
                  className="input-field"
                  value={lesson.class_group_id}
                  onChange={(e) => {
                    setConflict(null);
                    setLesson({ ...lesson, class_group_id: e.target.value });
                  }}
                >
                  <option value="">Choose a class</option>
                  {classGroups.map((group) => (
                    <option key={group.class_group_id} value={group.class_group_id}>
                      {group.year_label ? `${group.year_label} — ` : ""}
                      {classLabel(group)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lesson-subject" className="label">
                  Subject
                </label>
                <select
                  id="lesson-subject"
                  className="input-field"
                  value={lesson.subject_id}
                  onChange={(e) => {
                    setConflict(null);
                    setLesson({ ...lesson, subject_id: e.target.value });
                  }}
                >
                  <option value="">Choose a subject</option>
                  {subjects.map((area) => (
                    <option key={area.area_id} value={area.area_id}>
                      {area.name}
                      {area.code ? ` (${area.code})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lesson-day" className="label">
                  Day
                </label>
                <select
                  id="lesson-day"
                  className="input-field"
                  value={lesson.day_of_week}
                  onChange={(e) => {
                    setConflict(null);
                    setLesson({ ...lesson, day_of_week: Number(e.target.value) });
                  }}
                >
                  {DAY_NAMES.slice(1).map((day, index) => (
                    <option key={day} value={index + 1}>
                      {day}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lesson-period" className="label">
                  Period
                </label>
                <input
                  id="lesson-period"
                  type="number"
                  min={1}
                  max={12}
                  className="input-field"
                  value={lesson.period_number}
                  onChange={(e) => {
                    setConflict(null);
                    setLesson({ ...lesson, period_number: Number(e.target.value) });
                  }}
                />
              </div>
              <div>
                <label htmlFor="lesson-room" className="label">
                  Room (optional)
                </label>
                <input
                  id="lesson-room"
                  type="text"
                  className="input-field"
                  placeholder="Room 4"
                  value={lesson.room}
                  onChange={(e) => setLesson({ ...lesson, room: e.target.value })}
                />
              </div>
            </div>

            {selectedTeacher && (
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                {displayName(selectedTeacher)} currently carries {teacherLessons}/{teacherCap} lessons
                {teacherLessons + 1 > teacherCap ? " — this lesson takes them over the cap." : "."}
              </p>
            )}

            {conflict && (
              <div role="alert" className="mt-3 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-800 dark:text-red-300">
                <p className="font-medium">Lesson not added</p>
                <p>{conflict}</p>
              </div>
            )}

            <div className="mt-3 flex justify-end">
              <Button variant="primary" loading={savingLesson} onClick={addLesson}>
                Add lesson
              </Button>
            </div>
          </div>
        )}

        {orderedSlots.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No lessons on the timetable yet, so every teacher shows zero lessons. Add the first lesson above.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Day</th>
                  <th className="py-2 pr-3">Period</th>
                  <th className="py-2 pr-3">Class</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Teacher</th>
                  <th className="py-2 pr-3">Room</th>
                  {canManage && <th className="py-2">Remove</th>}
                </tr>
              </thead>
              <tbody>
                {orderedSlots.map((slot) => (
                  <tr key={slot.slot_id} className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600">
                    <td className="py-2 pr-3">{DAY_NAMES[slot.day_of_week] || `Day ${slot.day_of_week}`}</td>
                    <td className="py-2 pr-3">{slot.period_number}</td>
                    <td className="py-2 pr-3">{slot.class_label || "—"}</td>
                    <td className="py-2 pr-3">{subjectLabel(slot.subject_id)}</td>
                    <td className="py-2 pr-3 font-medium">{slot.teacher_name || "—"}</td>
                    <td className="py-2 pr-3">{slot.room || "—"}</td>
                    {canManage && (
                      <td className="py-2">
                        <button
                          type="button"
                          className="text-sm text-red-700 dark:text-red-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded"
                          onClick={() => setConfirmSlot(slot)}
                        >
                          Remove
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Substitutions</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Record an absence to get cover suggestions, then assign with one tap and notify by SMS.
            </p>
          </div>
          {canManage && (
            <Button
              variant="primary"
              onClick={() => {
                setAbsence({ staff_membership_id: "", absence_date: today(), reason: "" });
                setAbsenceOpen(true);
              }}
            >
              Record absence
            </Button>
          )}
        </div>

        {plan && (
          <div className="mb-5 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-4">
            <p className="mb-3 text-sm font-medium">
              Cover needed for {plan.teacher_name} on {plan.absence_date} ({DAY_NAMES[plan.day_of_week] || "day"}):{" "}
              {plan.lessons_that_day} lesson(s)
            </p>
            {plan.cover_suggestions.length === 0 && (
              <p className="text-sm text-emerald-700 dark:text-emerald-300">Every lesson now has cover.</p>
            )}
            <div className="space-y-4">
              {plan.cover_suggestions.map((suggestion) => (
                <div key={suggestion.slot.slot_id} className="rounded border border-slate-100 dark:border-slate-700 dark:border-slate-600 p-3">
                  <p className="text-sm">
                    Period {suggestion.slot.period_number} · {suggestion.slot.subject_id} ·{" "}
                    {suggestion.slot.class_label}
                    {suggestion.slot.room ? ` · ${suggestion.slot.room}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {suggestion.candidates.length === 0 && (
                      <span className="text-sm text-amber-700 dark:text-amber-300">No candidate found — assign manually.</span>
                    )}
                    {suggestion.candidates.slice(0, 4).map((candidate) => (
                      <button
                        key={candidate.membership_id}
                        type="button"
                        disabled={busy}
                        onClick={() => assign(plan.absence_id, suggestion.slot.slot_id, candidate.membership_id)}
                        className={`rounded border px-3 py-1 text-sm hover:border-brand-800 disabled:opacity-50 ${
                          candidate.free && candidate.qualified ? "border-emerald-300 dark:border-emerald-800" : "border-slate-200 dark:border-slate-700 dark:border-slate-600"
                        }`}
                      >
                        {candidate.name} · {candidate.employment_status} · {candidate.lessons_per_week} lessons
                        {candidate.qualified ? " · teaches it" : ""}
                        {candidate.free ? "" : " · busy then"}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mb-3 flex items-center gap-2">
          <label htmlFor="substitution-date" className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Cover register for
          </label>
          <input
            id="substitution-date"
            type="date"
            className="input-field w-44 py-1"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>

        {register.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No substitutions recorded for {date}.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3">Period</th>
                <th className="py-2 pr-3">Subject</th>
                <th className="py-2 pr-3">Absent</th>
                <th className="py-2 pr-3">Covering</th>
                <th className="py-2 pr-3">Room</th>
                <th className="py-2">SMS</th>
              </tr>
            </thead>
            <tbody>
              {register.map((row) => (
                <tr key={row.substitution_id} className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600">
                  <td className="py-2 pr-3">{row.period_number}</td>
                  <td className="py-2 pr-3">{row.subject_id}</td>
                  <td className="py-2 pr-3">{row.absent_name || "—"}</td>
                  <td className="py-2 pr-3 font-medium">{row.covering_name || "—"}</td>
                  <td className="py-2 pr-3">{row.room || "—"}</td>
                  <td className="py-2">
                    <Badge variant={row.sms_sent ? "success" : "default"}>{row.sms_sent ? "Sent" : "Not sent"}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Dialog open={absenceOpen} onClose={() => setAbsenceOpen(false)} title="Record an absence" className="max-w-lg">
        <div className="space-y-4">
          <div>
            <label htmlFor="absent-teacher" className="label">
              Teacher
            </label>
            <select
              id="absent-teacher"
              className="input-field"
              value={absence.staff_membership_id}
              onChange={(e) => setAbsence({ ...absence, staff_membership_id: e.target.value })}
            >
              <option value="">Choose a teacher</option>
              {rows.map((row) => (
                <option key={row.membership_id} value={row.membership_id}>
                  {displayName(row)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="absence-date" className="label">
              Date
            </label>
            <input
              id="absence-date"
              type="date"
              className="input-field"
              value={absence.absence_date}
              onChange={(e) => setAbsence({ ...absence, absence_date: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="absence-reason" className="label">
              Reason (optional)
            </label>
            <input
              id="absence-reason"
              type="text"
              className="input-field"
              placeholder="Sick leave, workshop, funeral…"
              value={absence.reason}
              onChange={(e) => setAbsence({ ...absence, reason: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAbsenceOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={recordAbsence}>
              Record and suggest cover
            </Button>
          </div>
        </div>
      </Dialog>
      <Dialog
        open={confirmSlot !== null}
        onClose={() => setConfirmSlot(null)}
        title="Remove timetable lesson?"
        className="max-w-md"
      >
        {confirmSlot && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Remove <strong>{subjectLabel(confirmSlot.subject_id)}</strong> with{" "}
              <strong>{confirmSlot.teacher_name || "assigned teacher"}</strong> on{" "}
              {DAY_NAMES[confirmSlot.day_of_week] || `Day ${confirmSlot.day_of_week}`} (Period{" "}
              {confirmSlot.period_number})? The teacher&apos;s weekly lesson count will drop by one.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setConfirmSlot(null)} disabled={busy}>
                Cancel
              </Button>
              <Button variant="danger" loading={busy} onClick={() => void removeLesson(confirmSlot)}>
                Remove lesson
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

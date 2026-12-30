import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import Button from "../components/atoms/Button";
import ViewState from "../components/organisms/ViewState";
import { FormField } from "../components/molecules/FormField";
import { LearningArea } from "../lib/types";
import { useToast } from "../components/toast/ToastProvider";

interface ClassGroupRow {
  class_group_id: string;
  year_id: string;
  year_label: string;
  grade_label: string;
  stream_name: string;
}

interface TeachingAssignmentRow {
  assignment_id: string;
  staff_membership_id: string;
  class_group_id: string;
  subject_id: string;
  academic_year_id: string;
}

interface TeacherRow {
  membership_id: string;
  user_id: string;
  first_name?: string;
  last_name?: string;
  email: string;
  phone_number: string;
  role: string;
}

export default function TeachingAllocationPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [areas, setAreas] = useState<LearningArea[]>([]);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const [classGroups, setClassGroups] = useState<ClassGroupRow[]>([]);
  const [yearId, setYearId] = useState("");
  const [classGroupId, setClassGroupId] = useState("");
  const [assignments, setAssignments] = useState<TeachingAssignmentRow[]>([]);
  const [allocation, setAllocation] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const loadInitial = useCallback(async () => {
    setState("loading");
    try {
      const [staffRes, areasRes, groupsRes] = await Promise.all([
        api.get("/staff"),
        api.get<LearningArea[]>("/curriculum/areas"),
        api.get<ClassGroupRow[]>("/structure/class-groups"),
      ]);
      const staff = Array.isArray(staffRes.data) ? staffRes.data : [];
      setTeachers(
        staff
          .filter((s: TeacherRow) =>
            ["TEACHER", "HEAD", "DEPUTY", "SCHOOL_ADMIN"].includes((s.role || "").toUpperCase()),
          )
          .map((s: TeacherRow) => ({ ...s })),
      );
      setAreas(Array.isArray(areasRes.data) ? areasRes.data : []);
      const groups = Array.isArray(groupsRes.data) ? groupsRes.data : [];
      setClassGroups(groups);
      if (groups.length > 0) {
        setYearId((prev) => prev || groups[0].year_id);
        setClassGroupId((prev) => prev || groups[0].class_group_id);
      }
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const loadAssignments = useCallback(async (groupId: string) => {
    if (!groupId) {
      setAssignments([]);
      setAllocation({});
      return;
    }
    try {
      const res = await api.get<TeachingAssignmentRow[]>("/structure/teaching-assignments", {
        params: { class_group_id: groupId },
      });
      const rows = Array.isArray(res.data) ? res.data : [];
      setAssignments(rows);
      const next: Record<string, string> = {};
      for (const row of rows) next[row.subject_id] = row.staff_membership_id;
      setAllocation(next);
    } catch {
      setAssignments([]);
      setAllocation({});
    }
  }, []);

  useEffect(() => {
    void loadAssignments(classGroupId);
  }, [classGroupId, loadAssignments]);

  const years = Array.from(
    new Map(classGroups.map((g) => [g.year_id, g.year_label || g.year_id])).entries(),
  );
  const groupsForYear = classGroups.filter((g) => !yearId || g.year_id === yearId);
  const activeClass = classGroups.find((g) => g.class_group_id === classGroupId);

  const teacherDisplayName = (teacher: TeacherRow) => {
    const full = `${teacher.first_name || ""} ${teacher.last_name || ""}`.trim();
    if (full) return `${full} (${teacher.role})`;
    return `${teacher.email || teacher.phone_number} (${teacher.role})`;
  };

  const assignedCount = areas.filter((a) => Boolean(allocation[a.area_id])).length;

  const handleSave = async () => {
    if (!classGroupId || !yearId) {
      toast("Choose an academic year and class first before saving allocations.", {
        title: "Select a class",
        type: "error",
      });
      return;
    }
    setSaving(true);
    try {
      const existingByArea = new Map(assignments.map((row) => [row.subject_id, row]));
      for (const area of areas) {
        const desired = allocation[area.area_id] || "";
        const existing = existingByArea.get(area.area_id);
        if (!desired) {
          if (existing) await api.delete(`/structure/teaching-assignments/${existing.assignment_id}`);
          continue;
        }
        if (existing?.staff_membership_id === desired) continue;
        if (existing) await api.delete(`/structure/teaching-assignments/${existing.assignment_id}`);
        await api.post("/structure/teaching-assignments", {
          staff_membership_id: desired,
          class_group_id: classGroupId,
          subject_id: area.area_id,
          academic_year_id: yearId,
        });
      }
      toast(
        `Saved ${assignedCount} of ${areas.length} learning areas for ${activeClass ? `${activeClass.grade_label} ${activeClass.stream_name}` : "this class"}. Teachers can now see these subjects in their markbooks.`,
        {
          title: "Teaching allocations saved",
          type: "success",
        },
      );
      await loadAssignments(classGroupId);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save teaching allocations.", {
        title: "Save failed",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={() => void loadInitial()} />;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-display">{t("teaching_allocation")}</h1>
          <p className="text-body">
            Assign a responsible teacher to each CBC learning area per class so staff only see their subjects when recording assessments.
          </p>
        </div>
        <div className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">
          <span className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{assignedCount}</span> / {areas.length} learning areas allocated
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
          <FormField label={t("academic_year")}>
            <select
              className="input-field"
              value={yearId}
              onChange={(e) => {
                setYearId(e.target.value);
                const first = classGroups.find((g) => g.year_id === e.target.value);
                setClassGroupId(first?.class_group_id || "");
              }}
            >
              <option value="">{t("select", { defaultValue: "Select" })}</option>
              {years.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t("class_group", { defaultValue: "Class" })} helper="Changes apply to the selected class when you click Save Allocations.">
            <select
              className="input-field"
              value={classGroupId}
              onChange={(e) => setClassGroupId(e.target.value)}
            >
              <option value="">{t("select", { defaultValue: "Select" })}</option>
              {groupsForYear.map((g) => (
                <option key={g.class_group_id} value={g.class_group_id}>
                  {g.grade_label} {g.stream_name}
                </option>
              ))}
            </select>
          </FormField>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <table className="w-full text-left min-w-[640px]">
            <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
              <tr>
                <th className="px-5 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">{t("learning_area")}</th>
                <th className="px-5 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">{t("teacher_label")}</th>
                <th className="px-5 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">{t("status")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {areas.map((area) => {
                const assigned = allocation[area.area_id];
                return (
                  <tr key={area.area_id} className="hover:bg-slate-50 dark:bg-slate-900 transition-colors">
                    <td className="px-5 py-3.5 text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50">
                      <div className="font-medium">{area.name}</div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{area.code}</div>
                    </td>
                    <td className="px-5 py-3.5 text-sm">
                      <select
                        className="input-field w-full max-w-xs"
                        aria-label={`Teacher for ${area.name}`}
                        value={assigned || ""}
                        onChange={(e) => {
                          const value = e.target.value;
                          setAllocation((prev) => {
                            const next = { ...prev };
                            if (value) next[area.area_id] = value;
                            else delete next[area.area_id];
                            return next;
                          });
                        }}
                      >
                        <option value="">{t("unassigned")}</option>
                        {teachers.map((teacher) => (
                          <option key={teacher.membership_id} value={teacher.membership_id}>
                            {teacherDisplayName(teacher)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-5 py-3.5 text-sm">
                      {!assigned ? (
                        <Badge variant="warning">{t("unassigned")}</Badge>
                      ) : (
                        <Badge variant="success">Assigned</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
              {areas.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-5 py-12 text-center text-slate-500 dark:text-slate-400">
                    {t("no_learning_areas")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Unassigned learning areas still allow Head Teachers / School Admins to enter marks, but regular teachers will only see subjects assigned here.
          </p>
          <Button variant="primary" onClick={handleSave} loading={saving} disabled={!classGroupId}>
            Save Allocations
          </Button>
        </div>
      </Card>
    </div>
  );
}

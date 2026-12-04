import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { useAuthStore } from "../../lib/authStore";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import ViewState from "../../components/organisms/ViewState";
import OfflineNotice from "../../components/atoms/OfflineNotice";
import { cacheReference, readReference } from "../../lib/offline";
import { Learner } from "../../lib/types";

/**
 * A teacher's class list.
 *
 * The backend has no endpoint that maps the signed-in user to their own teaching
 * assignments (`/staff` is administrator-only and `/me/memberships` carries no
 * membership id), so this page cannot honestly claim to know which classes are
 * "mine". What it can do — with endpoints a teacher is allowed to call — is let
 * them pick a class and find a learner by name or admission number, which is
 * what a teacher in a 600-learner school actually needs. A per-teacher filter is
 * a small backend follow-up, not a rewrite of this screen.
 */

interface ClassGroupRow {
  class_group_id: string;
  year_id: string;
  year_label?: string;
  grade_label: string;
  stream_name: string;
}

const classLabel = (g: ClassGroupRow) =>
  `${g.grade_label ?? ""} ${g.stream_name ?? ""}`.trim() || "Unnamed class";

export default function MyClassesPage() {
  const { t } = useTranslation();
  const { tenantId } = useAuthStore();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [learners, setLearners] = useState<Learner[]>([]);
  const [classes, setClasses] = useState<ClassGroupRow[]>([]);
  const [query, setQuery] = useState("");
  const [classId, setClassId] = useState<string>("");
  const [source, setSource] = useState<"network" | "cache">("network");
  const [cachedAt, setCachedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [learnerRes, classRes] = await Promise.all([
        api.get<Learner[]>("/learners"),
        // Teachers may read class groups (RoleAcademicStaff); a failure here
        // must not hide the roster, so it degrades to "no class filter".
        api
          .get<ClassGroupRow[]>("/structure/class-groups")
          .catch(() => ({ data: [] as ClassGroupRow[] })),
      ]);
      const roster = Array.isArray(learnerRes.data) ? learnerRes.data : [];
      const groups = Array.isArray(classRes.data) ? classRes.data : [];
      setLearners(roster);
      setClasses(groups);
      setSource("network");
      setState("content");
      if (tenantId) {
        // A teacher checks their roll every morning; save it so the same list
        // opens when the staffroom connection is down.
        await Promise.all([
          cacheReference(tenantId, "classes.learners", roster),
          cacheReference(tenantId, "classes.groups", groups),
        ]);
      }
    } catch {
      const [cachedRoster, cachedGroups] = tenantId
        ? await Promise.all([
            readReference<Learner[]>(tenantId, "classes.learners"),
            readReference<ClassGroupRow[]>(tenantId, "classes.groups"),
          ])
        : [null, null];
      if (cachedRoster) {
        setLearners(cachedRoster.data);
        setClasses(cachedGroups?.data ?? []);
        setSource("cache");
        setCachedAt(cachedRoster.cachedAt);
        setState("content");
      } else {
        setState("error");
      }
    }
  }, [tenantId]);

  useEffect(() => { load(); }, [load]);

  const offlineNotice =
    source === "cache" ? <OfflineNotice what="the class list" cachedAt={cachedAt} note="New marks still save on this device and sync when the connection returns." /> : null;

  const selectedClass = classes.find((c) => c.class_group_id === classId) || null;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return learners.filter((l) => {
      if (selectedClass) {
        const sameGrade = (l.grade_label ?? "") === (selectedClass.grade_label ?? "");
        const sameStream = (l.stream_name ?? "") === (selectedClass.stream_name ?? "");
        if (!sameGrade || !sameStream) return false;
      }
      if (!q) return true;
      const name = `${l.first_name ?? ""} ${l.last_name ?? ""}`.toLowerCase();
      const admission = (l.admission_number ?? "").toLowerCase();
      return name.includes(q) || admission.includes(q);
    });
  }, [learners, selectedClass, query]);

  const groups = useMemo(() => {
    const map = new Map<string, Learner[]>();
    visible.forEach((l) => {
      const key = `${l.grade_label ?? "Ungraded"} — ${l.stream_name ?? "General"}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(l);
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible]);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={load} />;

  if (learners.length === 0) {
    return (
      <div className="p-4">
        <ViewState state="empty" message={t("teacher.no_classes")} />
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4">
      {offlineNotice}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("teacher.find_learner", { defaultValue: "Find a learner by name or admission number" })}
          aria-label={t("teacher.find_learner", { defaultValue: "Find a learner" })}
          className="input-field w-full sm:max-w-sm"
        />
        {classes.length > 0 && (
          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            aria-label={t("teacher.choose_class", { defaultValue: "Class" })}
            className="w-full sm:w-56 rounded-lg border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="">{t("teacher.all_classes", { defaultValue: "All classes" })}</option>
            {classes.map((c) => (
              <option key={c.class_group_id} value={c.class_group_id}>
                {classLabel(c)}
              </option>
            ))}
          </select>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-center">
          <p className="text-sm text-slate-600">
            {t("teacher.no_match", { defaultValue: "No learner matches that search." })}
          </p>
          <button
            type="button"
            onClick={() => { setQuery(""); setClassId(""); }}
            className="mt-3 text-sm font-medium text-brand-800 hover:underline"
          >
            {t("common.reset", { defaultValue: "Reset" })}
          </button>
        </div>
      ) : (
        groups.map(([label, classLearners]) => (
          <Card key={label} className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-heading font-display">{label}</h2>
                <p className="text-caption text-muted">
                  {classLearners.length} {t("learners", { defaultValue: "learners" })}
                </p>
              </div>
              <Badge variant="default">{t("teacher.online", { defaultValue: "Online" })}</Badge>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {classLearners.map((l) => (
                <div
                  key={l.learner_id}
                  className="flex flex-col items-center gap-1 p-3 rounded-xl bg-gray-50 border border-gray-100"
                >
                  <div
                    aria-hidden="true"
                    className="w-12 h-12 rounded-full bg-gray-200 flex items-center justify-center text-sm font-semibold text-gray-600"
                  >
                    {(l.first_name ?? "?").charAt(0)}
                    {(l.last_name ?? "").charAt(0)}
                  </div>
                  <span className="text-xs font-medium text-gray-900 truncate w-full text-center">
                    {l.first_name} {l.last_name}
                  </span>
                  <span className="text-xs text-gray-500">{l.admission_number}</span>
                </div>
              ))}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

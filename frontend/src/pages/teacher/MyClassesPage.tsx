import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import Card from "../../components/atoms/Card";
import Button from "../../components/atoms/Button";
import ViewState from "../../components/organisms/ViewState";
import { Learner } from "../../lib/types";

function initialsOf(first?: string, last?: string) {
  return `${(first || "").charAt(0)}${(last || "").charAt(0)}`.toUpperCase() || "L";
}

export default function MyClassesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [learners, setLearners] = useState<Learner[]>([]);

  const load = () => {
    setState("loading");
    api
      .get<Learner[]>("/learners")
      .then((r) => {
        setLearners(Array.isArray(r.data) ? r.data : []);
        setState("content");
      })
      .catch(() => setState("error"));
  };

  useEffect(() => {
    load();
  }, []);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={load} />;

  const groups = new Map<string, Learner[]>();
  learners.forEach((l) => {
    const key = `${l.grade_label ?? "Ungraded"} — ${l.stream_name ?? "General"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(l);
  });

  if (groups.size === 0) return <ViewState state="empty" message={t("teacher.no_classes")} />;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-display">My Classes</h1>
          <p className="text-body mt-0.5">Active learner rosters synced for offline grading and roll call.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => navigate("/teacher/attendance")}>
            Take Roll Call
          </Button>
          <Button variant="primary" size="sm" onClick={() => navigate("/teacher/grading")}>
            Open Grading Grid
          </Button>
        </div>
      </div>

      {Array.from(groups.entries()).map(([label, classLearners]) => (
        <Card key={label} className="p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-heading">{label}</h2>
              <p className="text-caption tabular-nums mt-0.5">
                {classLearners.length} {t("learners", { defaultValue: "learners" })}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {classLearners.map((l) => (
              <div
                key={l.learner_id}
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600"
              >
                <div className="w-11 h-11 rounded-full bg-brand-800/10 text-brand-800 flex items-center justify-center text-xs font-bold">
                  {initialsOf(l.first_name, l.last_name)}
                </div>
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate w-full text-center">
                  {l.first_name} {l.last_name}
                </span>
                <span className="text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{l.admission_number}</span>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

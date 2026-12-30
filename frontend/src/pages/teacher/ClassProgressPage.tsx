import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../lib/authStore";
import { api } from "../../lib/api";
import Card, { KPIStatCard, KPIStrip } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { getAssessmentResults } from "../../lib/offline";
import { Learner, AssessmentResult } from "../../lib/types";

export default function ClassProgressPage() {
  const { t } = useTranslation();
  const { tenantId } = useAuthStore();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [learners, setLearners] = useState<Learner[]>([]);
  const [results, setResults] = useState<AssessmentResult[]>([]);

  useEffect(() => {
    api.get<Learner[]>("/learners")
      .then((r) => { setLearners(Array.isArray(r.data) ? r.data : []); setState("content"); })
      .catch(() => setState("error"));
    if (tenantId) {
      getAssessmentResults(tenantId).then((saved) => {
        setResults(saved.map((r) => r.payload as AssessmentResult));
      });
    }
  }, [tenantId]);

  if (state === "loading") return <ViewState state="loading" />;
  if (learners.length === 0) return <ViewState state="empty" message={t("teacher.no_learners")} />;

  const totalLearners = learners.length;
  const gradedLearners = new Set(results.map((r) => r.learner_id)).size;
  const pendingLearners = Math.max(0, totalLearners - gradedLearners);
  const ee = results.filter((r) => r.level_code === "EE").length;
  const me = results.filter((r) => r.level_code === "ME").length;
  const ae = results.filter((r) => r.level_code === "AE").length;
  const be = results.filter((r) => r.level_code === "BE").length;

  const support = learners
    .map((l) => {
      const r = results.find((x) => x.learner_id === l.learner_id);
      return { ...l, level_code: r?.level_code ?? null };
    })
    .filter((l) => !l.level_code || l.level_code === "BE" || l.level_code === "AE");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-display font-display">{t("teacher.class_progress")}</h1>
        <p className="text-caption mt-1">
          {t("teacher.class_progress_sub", { defaultValue: "CBC performance distribution and learners needing extra support." })}
        </p>
      </div>

      <KPIStrip columns={2}>
        <KPIStatCard
          bare
          title={t("total_learners", { defaultValue: "Total learners" })}
          value={totalLearners}
        />
        <KPIStatCard
          bare
          title={t("teacher.graded_learners", { defaultValue: "Graded" })}
          value={gradedLearners}
          tone={pendingLearners > 0 ? "warning" : "success"}
          footnote={`${pendingLearners} ${t("teacher.pending", { defaultValue: "pending" })}`}
        />
      </KPIStrip>

      <KPIStrip columns={4}>
        <KPIStatCard bare title="EE" value={ee} footnote={t("level_exceeding")} />
        <KPIStatCard bare title="ME" value={me} footnote={t("level_meeting")} />
        <KPIStatCard bare title="AE" value={ae} footnote={t("level_approaching")} />
        <KPIStatCard
          bare
          title="BE"
          value={be}
          tone={be > 0 ? "warning" : "default"}
          footnote={t("level_below")}
        />
      </KPIStrip>

      <Card padded={false}>
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <h2 className="text-heading">
            {t("teacher.learners_needing_support", { defaultValue: "Learners needing support" })}
          </h2>
        </div>
        <DataTable
          embedded
          data={support}
          columns={[
            { key: "admission_number", header: t("admission_number") },
            { key: "first_name", header: t("first_name") },
            { key: "last_name", header: t("last_name") },
            { key: "grade_label", header: t("grade") },
            {
              key: "level_code",
              header: t("level"),
              render: (row) => (
                <Badge variant={row.level_code === "BE" ? "danger" : row.level_code === "AE" ? "warning" : "default"}>
                  {row.level_code ?? "—"}
                </Badge>
              ),
            },
          ]}
          emptyMessage={t("teacher.all_on_track", { defaultValue: "All learners on track" })}
          keyField="learner_id"
        />
      </Card>
    </div>
  );
}

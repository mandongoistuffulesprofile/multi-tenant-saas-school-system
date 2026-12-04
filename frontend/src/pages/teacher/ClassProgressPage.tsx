import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../lib/authStore";
import { api } from "../../lib/api";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import { KPIStatCard } from "../../components/atoms/Card";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import OfflineNotice from "../../components/atoms/OfflineNotice";
import { cacheReference, getAssessmentResults, readReference } from "../../lib/offline";
import { Learner, AssessmentResult } from "../../lib/types";

export default function ClassProgressPage() {
  const { t } = useTranslation();
  const { tenantId } = useAuthStore();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [learners, setLearners] = useState<Learner[]>([]);
  const [results, setResults] = useState<AssessmentResult[]>([]);
  const [source, setSource] = useState<"network" | "cache">("network");
  const [cachedAt, setCachedAt] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const r = await api.get<Learner[]>("/learners");
        if (cancelled) return;
        const roster = Array.isArray(r.data) ? r.data : [];
        setLearners(roster);
        setSource("network");
        setState("content");
        if (tenantId) await cacheReference(tenantId, "progress.learners", roster);
      } catch {
        if (cancelled) return;
        // The grades on this screen already come from this device, so the only
        // thing the network provides is the roster. Losing it should not turn a
        // progress review into an error page.
        const cached = tenantId ? await readReference<Learner[]>(tenantId, "progress.learners") : null;
        if (cancelled) return;
        if (cached) {
          setLearners(cached.data);
          setSource("cache");
          setCachedAt(cached.cachedAt);
          setState("content");
        } else {
          setState("error");
        }
      }
    };

    load();
    if (tenantId) {
      getAssessmentResults(tenantId).then((saved) => {
        if (!cancelled) setResults(saved.map((r) => r.payload as AssessmentResult));
      });
    }
    return () => { cancelled = true; };
  }, [tenantId]);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="offline"
        message="You are offline and this device has no saved learner list yet. Open this screen once with a connection to save a copy."
      />
    );
  }
  if (learners.length === 0) return <ViewState state="empty" message={t("teacher.no_learners")} />;

  const offlineNotice =
    source === "cache" ? <OfflineNotice what="the learner list" cachedAt={cachedAt} note="The grades below are the ones saved on this device." /> : null;

  const totalLearners = learners.length;
  const gradedLearners = new Set(results.map((r) => r.learner_id)).size;
  const ee = results.filter((r) => r.level_code === "EE").length;
  const me = results.filter((r) => r.level_code === "ME").length;
  const ae = results.filter((r) => r.level_code === "AE").length;
  const be = results.filter((r) => r.level_code === "BE").length;

        const support = learners.map((l) => {
          const r = results.find((x) => x.learner_id === l.learner_id);
          return { ...l, level_code: r?.level_code ?? null };
        }).filter((l) => !l.level_code || l.level_code === "BE" || l.level_code === "AE");

  return (
    <div className="p-4 space-y-6">
      {offlineNotice}
      <h1 className="text-display font-display">{t("teacher.class_progress")}</h1>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPIStatCard title={t("total_learners", { defaultValue: "Total Learners" })} value={totalLearners} />
        <KPIStatCard title={t("teacher.graded_learners", { defaultValue: "Graded" })} value={gradedLearners} trend={{ label: t("teacher.pending", { defaultValue: "pending" }), value: totalLearners - gradedLearners, positive: false }} />
        <KPIStatCard title="EE" value={ee} trend={{ label: t("level_exceeding"), value: ee, positive: true }} />
        <KPIStatCard title="ME" value={me} trend={{ label: t("level_meeting"), value: me, positive: true }} />
        <KPIStatCard title="AE" value={ae} trend={{ label: t("level_approaching"), value: ae, positive: false }} />
        <KPIStatCard title="BE" value={be} trend={{ label: t("level_below"), value: be, positive: false }} />
      </div>

      <Card className="p-4">
        <h3 className="text-heading mb-3">{t("teacher.learners_needing_support", { defaultValue: "Learners Needing Support" })}</h3>
        <DataTable
          data={support}
          columns={[
            { key: "admission_number", header: t("admission_number") },
            { key: "first_name", header: t("first_name") },
            { key: "last_name", header: t("last_name") },
            { key: "grade_label", header: t("grade") },
            { key: "level_code", header: t("level"), render: (row) => <Badge variant="default">{row.level_code ?? "—"}</Badge> },
          ]}
          emptyMessage={t("teacher.all_on_track", { defaultValue: "All learners on track" })}
          keyField="learner_id"
        />
      </Card>
    </div>
  );
}

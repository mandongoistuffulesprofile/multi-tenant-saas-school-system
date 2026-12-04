import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../lib/authStore";
import { api } from "../../lib/api";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ViewState from "../../components/organisms/ViewState";
import OfflineNotice from "../../components/atoms/OfflineNotice";
import DataTable from "../../components/organisms/DataTable";
import {
  recordOfflineAssessment,
  getAssessmentResults,
  getDeviceId,
  cacheReference,
  readReference,
} from "../../lib/offline";
import { Learner, AssessmentResult, LevelCode } from "../../lib/types";
import { useToast } from "../../components/toast/ToastProvider";
import { onSyncChange } from "../../lib/sync";
import {
  cellKey,
  cellStateLabel,
  cellStatesFromRecords,
  summariseCellStates,
  CellSyncState,
} from "../../lib/gradingSync";

const LEARNER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FOUR_LEVELS: LevelCode[] = ["EE", "ME", "AE", "BE"];
const EIGHT_LEVELS: LevelCode[] = ["EE1", "EE2", "ME1", "ME2", "AE1", "AE2", "BE1", "BE2"];

const levelColor = (level: LevelCode) => {
  const band = level.slice(0, 2);
  if (band === "EE") return "bg-kenyan-green/20 text-kenyan-green border-kenyan-green";
  if (band === "ME") return "bg-blue-100 text-blue-700 border-blue-200";
  if (band === "AE") return "bg-amber-100 text-amber-700 border-amber-200";
  return "bg-red-100 text-red-700 border-red-200";
};

interface GradingCell {
  learnerId: string;
  learnerName: string;
  subStrandId: string;
  subStrandName: string;
  level?: LevelCode;
  points?: number;
}

export default function GradingGridPage() {
  const [syncing, setSyncing] = useState(false);
  const { tenantId } = useAuthStore();

  const handleInstantSync = async () => {
    if (syncing) return;
    const entries = Object.entries(cells).map(([key, level]) => {
      const sep = key.lastIndexOf("|");
      const learnerId = key.slice(0, sep);
      const subStrandId = key.slice(sep + 1);
      const clientUuid = `${selectedEvent}:${learnerId}:${subStrandId}`;
      return {
        event_id: selectedEvent,
        learner_id: learnerId,
        sub_strand_id: subStrandId || undefined,
        level_code: level,
        state: "SUBMITTED",
        client_uuid: clientUuid,
        device_id: getDeviceId(),
        client_ts: new Date().toISOString(),
      };
    });
    if (!entries.length || entries.some((e) => !e.sub_strand_id)) {
      toast("Select a sub-strand and grade at least one learner first.", { type: "error" });
      return;
    }
    setSyncing(true);
    const keys = entries.map((e) => cellKey(e.learner_id, e.sub_strand_id ?? ""));
    // The grid says "syncing" per cell instead of one spinner for a whole class.
    setCellStates((s) => {
      const next = { ...s };
      keys.forEach((key) => { next[key] = "syncing"; });
      return next;
    });
    try {
      const r = await api.post("/assessment/results/batch", {
        assessment_event_id: selectedEvent,
        results: entries,
      });
      // Prefer the per-item answer when the server sends one: with a partial
      // failure the aggregate count cannot say which cells were stored.
      const results: any[] | null = Array.isArray(r.data?.results) ? r.data.results : null;
      const applied = new Set<string>();
      if (results) {
        for (const item of results) {
          const uuid = String(item?.client_uuid ?? "");
          if (uuid && String(item?.status ?? "").toUpperCase() === "APPLIED") applied.add(uuid);
        }
      }
      const failed = r.data?.failed ?? 0;
      const delivered = (e: { client_uuid: string }) =>
        results ? applied.has(e.client_uuid) : failed === 0;

      const deliveredEntries = entries.filter(delivered);
      const pendingEntries = entries.filter((e) => !delivered(e));

      // Only delivered cells are recorded as synced. The previous version
      // marked every entry synced even when the server reported failures, so
      // those marks were silently dropped instead of staying queued.
      await Promise.all(
        deliveredEntries.map((e) =>
          recordOfflineAssessment(tenantId!, {
            id: e.client_uuid,
            client_uuid: e.client_uuid,
            learner_id: e.learner_id,
            event_id: selectedEvent,
            sub_strand_id: e.sub_strand_id,
            level_code: e.level_code,
            state: "SUBMITTED",
            version: 1,
            device_id: getDeviceId(),
            client_ts: new Date().toISOString(),
            teacher_id: roles.includes("TEACHER") ? (useAuthStore.getState().userId || "") : "",
          } as any, { enqueue: false }),
        ),
      );

      setCellStates((s) => {
        const next = { ...s };
        deliveredEntries.forEach((e) => { next[cellKey(e.learner_id, e.sub_strand_id ?? "")] = "synced"; });
        pendingEntries.forEach((e) => { next[cellKey(e.learner_id, e.sub_strand_id ?? "")] = "pending"; });
        return next;
      });

      toast(
        pendingEntries.length > 0
          ? `Synced ${deliveredEntries.length}/${entries.length} results; ${pendingEntries.length} remain on this device.`
          : `Synced ${deliveredEntries.length}/${entries.length} results to the server.`,
        { type: pendingEntries.length > 0 ? "error" : "success" },
      );
    } catch {
      // Nothing reached the server: the rows stay queued and the cells say so.
      setCellStates((s) => {
        const next = { ...s };
        keys.forEach((key) => { next[key] = "pending"; });
        return next;
      });
      toast("Sync failed — results stay queued offline.", { type: "error" });
    } finally {
      setSyncing(false);
    }
  };

  const { t } = useTranslation();
  const { toast } = useToast();
  const { roles } = useAuthStore();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [learners, setLearners] = useState<Learner[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<string>("");
  const [cells, setCells] = useState<Record<string, LevelCode>>({}); // key: learnerId|subStrandId
  // Per-cell delivery state, read from the rows on this device rather than
  // assumed: a tap is only "saved" once the row says so.
  const [cellStates, setCellStates] = useState<Record<string, CellSyncState>>({});
  const [subStrands, setSubStrands] = useState<any[]>([]);
  const [selectedSubStrand, setSelectedSubStrand] = useState<string>("");
  const [gradingMode, setGradingMode] = useState<string>("AUTO");
  const [source, setSource] = useState<"network" | "cache">("network");
  const [cachedAt, setCachedAt] = useState<string | null>(null);

  useEffect(() => {
    api.get("/grading/settings")
      .then((r) => setGradingMode(r.data?.config?.scale || "AUTO"))
      .catch(() => setGradingMode("AUTO"));
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const [eventsRes, learnerRes] = await Promise.all([
          api.get<any[]>("/assessment/events"),
          api.get<Learner[]>("/learners"),
        ]);
        if (cancelled) return;
        const eventRows = Array.isArray(eventsRes.data) ? eventsRes.data : [];
        const roster = Array.isArray(learnerRes.data) ? learnerRes.data : [];
        setEvents(eventRows);
        setLearners(roster);
        setSource("network");
        setState("content");
        if (tenantId) {
          // Grading needs the event list and the roster before a single tap, so
          // both are saved for the next cold start without a connection.
          await Promise.all([
            cacheReference(tenantId, "grading.events", eventRows),
            cacheReference(tenantId, "grading.learners", roster),
          ]);
        }
      } catch {
        if (cancelled) return;
        const [cachedEvents, cachedRoster] = tenantId
          ? await Promise.all([
              readReference<any[]>(tenantId, "grading.events"),
              readReference<Learner[]>(tenantId, "grading.learners"),
            ])
          : [null, null];
        if (cancelled) return;
        if (cachedEvents && cachedRoster) {
          setEvents(cachedEvents.data);
          setLearners(cachedRoster.data);
          setSource("cache");
          setCachedAt(cachedEvents.cachedAt);
          setState("content");
        } else {
          // A failed request is not "no events". Saying that hid the network
          // failure behind an empty state a teacher could not act on.
          setState("error");
        }
      }
    };

    load();
    return () => { cancelled = true; };
  }, [tenantId]);

  // Load the KICD sub-strands for the chosen learning area. Results are
  // captured against a real sub_strand_id; sending a learning-area id used to
  // violate the foreign key and silently discard the grade.
  useEffect(() => {
    if (!selectedEvent) return;
    const ev = events.find((e) => e.event_id === selectedEvent);
    if (!ev?.learning_area_id) return;
    let alive = true;
    setSubStrands([]);
    setSelectedSubStrand("");
    api.get<any[]>("/curriculum/strands", { params: { area_id: ev.learning_area_id } })
      .then(async (r) => {
        const strands = Array.isArray(r.data) ? r.data : [];
        const lists = await Promise.all(strands.map((st: any) =>
          api.get<any[]>("/curriculum/sub-strands", { params: { strand_id: st.strand_id } })
            .then((x) => Array.isArray(x.data) ? x.data : [])
            .catch(() => [])
        ));
        if (!alive) return;
        const flat = lists.flat();
        setSubStrands(flat);
        setSelectedSubStrand(flat[0]?.sub_strand_id || "");
      })
      .catch(() => { if (alive) setSubStrands([]); });
    return () => { alive = false; };
  }, [selectedEvent, events]);

  const refreshSaved = useCallback(async () => {
    if (!tenantId) return;
    const saved = await getAssessmentResults(tenantId);
    const levels: Record<string, LevelCode> = {};
    saved.forEach((r) => {
      const p = r.payload as any;
      if (!LEARNER_UUID.test(String(p.learner_id || ""))) return; // skip stale/corrupt offline rows
      const key = cellKey(p.learner_id, p.sub_strand_id ?? "");
      if (p.level_code) levels[key] = p.level_code;
    });
    setCells(levels);
    setCellStates(cellStatesFromRecords(saved));
  }, [tenantId]);

  useEffect(() => {
    refreshSaved().catch(() => undefined);
    // The background sync flips delivered rows; re-read when it reports a run
    // so the grid stops claiming a mark is still waiting.
    return onSyncChange(() => {
      refreshSaved().catch(() => undefined);
    });
  }, [refreshSaved]);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="offline"
        message="You are offline and this device has no saved assessment events yet. Open this screen once with a connection to save a copy."
      />
    );
  }
  if (events.length === 0) return <ViewState state="empty" message={'No assessment events'} />;

  const offlineNotice = source === "cache" ? (
    <OfflineNotice what="assessment events" cachedAt={cachedAt} />
  ) : null;

  if (!selectedEvent) {
    return (
      <div className="p-4 space-y-4">
        {offlineNotice}
        <Card className="p-4">
          <h2 className="text-heading mb-3">{t("teacher.grading")}</h2>
          <p className="text-body mb-4">{'Select an assessment event to start grading'}</p>
          <div className="space-y-2">
            {events.map((e) => (
              <Button
                key={e.event_id}
                variant={selectedEvent === e.event_id ? "primary" : "secondary"}
                fullWidth
                onClick={() => setSelectedEvent(e.event_id)}
              >
                {e.assessment_type} — {e.learning_area_name || e.learning_area_id}
                {e.grade_label ? ` · ${e.grade_label}` : ""} ({e.status})
              </Button>
            ))}
          </div>
        </Card>
      </div>
    );
  }

  const event = events.find((e) => e.event_id === selectedEvent);
  if (!event) return <ViewState state="empty" />;

  const band = event.level_band || "";
  const resolvedScale = gradingMode === "EIGHT_POINT"
    ? "EIGHT_POINT"
    : gradingMode === "FOUR_BAND"
      ? "FOUR_BAND"
      : (band === "UPPER_PRIMARY" || band === "JSS" ? "EIGHT_POINT" : "FOUR_BAND");
  const levels = resolvedScale === "EIGHT_POINT" ? EIGHT_LEVELS : FOUR_LEVELS;

  const grid = learners.map((l) => ({
    learnerId: l.learner_id,
    learnerName: `${l.first_name} ${l.last_name}`,
    subStrandId: selectedSubStrand,
    subStrandName: selectedSubStrand,
    level: selectedSubStrand ? cells[cellKey(l.learner_id, selectedSubStrand)] as LevelCode | undefined : undefined,
    syncLabel: selectedSubStrand
      ? cellStateLabel(cellStates[cellKey(l.learner_id, selectedSubStrand)])
      : null,
  }));

  const summary = summariseCellStates(cellStates);

  const handleLevel = (learnerId: string, level: LevelCode) => {
    if (!selectedSubStrand) {
      toast("Select a sub-strand before grading.", { type: "error" });
      return;
    }
    const key = cellKey(learnerId, selectedSubStrand);
    setCells((c) => ({ ...c, [key]: level }));
    setCellStates((s) => ({ ...s, [key]: "pending" }));
    const clientId = `${selectedEvent}:${learnerId}:${selectedSubStrand}`;
    recordOfflineAssessment(tenantId!, {
      id: clientId,
      client_uuid: clientId,
      learner_id: learnerId,
      event_id: selectedEvent,
      sub_strand_id: selectedSubStrand,
      level_code: level,
      state: "DRAFT",
      version: 1,
      device_id: getDeviceId(),
      client_ts: new Date().toISOString(),
      teacher_id: roles.includes("TEACHER") ? (useAuthStore.getState().userId || "") : "",
    } as any);
  };

  const syncedCount = Object.values(cells).length;
  const total = grid.length;

  return (
    <div className="p-4 space-y-4">
      {offlineNotice}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-heading font-display">{event.assessment_type}</h2>
          <p className="text-caption text-muted">
            {event.learning_area_name || event.learning_area_id}
            {event.grade_label ? ` · ${event.grade_label}` : ""}
            {` · ${resolvedScale === "EIGHT_POINT" ? "8-point" : "4-band"}`}
          </p>
        </div>
        <div className="text-right">
          <div className="text-xs font-bold text-gray-900">{syncedCount}/{total}</div>
          <div className="text-caption text-muted">{'graded'}</div>
          {summary.pending > 0 && (
            <div className="text-[10px] font-semibold text-amber-700">
              {summary.pending} waiting to sync
            </div>
          )}
          {summary.failed > 0 && (
            <div className="text-[10px] font-semibold text-red-700">
              {summary.failed} need attention
            </div>
          )}
          <button
            type="button"
            onClick={handleInstantSync}
            disabled={syncing}
            className="mt-1 px-3 py-1 text-xs font-semibold rounded-full bg-kenyan-green/10 text-kenyan-green border border-kenyan-green/30 hover:bg-kenyan-green/20 disabled:opacity-50"
          >
            {syncing ? "Syncing…" : 'Sync now'}
          </button>
        </div>
      </div>

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <label className="text-xs font-medium text-gray-600">
            Sub-strand
            <select
              className="ml-2 border border-gray-300 rounded-lg px-2 py-1 text-sm"
              value={selectedSubStrand}
              onChange={(e) => setSelectedSubStrand(e.target.value)}
            >
              {subStrands.length === 0 && <option value="">No sub-strands loaded</option>}
              {subStrands.map((ss: any) => (
                <option key={ss.sub_strand_id} value={ss.sub_strand_id}>
                  {ss.code ? `${ss.code} · ` : ""}{ss.name}
                </option>
              ))}
            </select>
          </label>
          {subStrands.length === 0 && (
            <span className="text-xs text-amber-700">
              No KICD sub-strands exist for this learning area yet. Ask an administrator to check the Curriculum tree.
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[600px]">
            <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase sticky left-0 bg-white z-10">{t("learner")}</th>
                <th className="px-3 py-2 text-xs font-medium text-gray-500 uppercase">
                  {subStrands.find((ss: any) => ss.sub_strand_id === selectedSubStrand)?.name || "Sub-strand"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {grid.map((cell) => (
                <tr key={cell.learnerId} className="hover:bg-gray-50 transition-colors">
                  <td className="px-3 py-3 text-sm font-medium text-gray-900 sticky left-0 bg-white z-10 whitespace-nowrap">
                    {cell.learnerName}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex gap-1">
                      {levels.map((lv) => {
                        const active = cell.level === lv;
                        return (
                          <Button
                            key={lv}
                            variant="ghost"
                            size="sm"
                            onClick={() => handleLevel(cell.learnerId, lv)}
                            disabled={!selectedSubStrand}
                            className={`w-10 h-10 rounded-lg text-xs font-bold border ${
                              active ? levelColor(lv) : "bg-white border-gray-300 text-gray-600 hover:border-gray-500"
                            } disabled:opacity-40`}
                          >
                            {lv}
                          </Button>
                        );
                      })}
                    </div>
                    {cell.syncLabel && (
                      <span className={`mt-1 block text-[10px] font-semibold ${cell.syncLabel.tone}`}>
                        {cell.syncLabel.text}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-caption text-muted mt-2 text-right">{'Tap a level to grade a learner. Changes save automatically.'}</p>
      </Card>
    </div>
  );
}

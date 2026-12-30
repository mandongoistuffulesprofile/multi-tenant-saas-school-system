import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";

type Grade = { grade_id: string; grade_label: string; level_band: string; lessons_per_week: number };
type Term = { term_id: string; year_id: string; term_number: number; term_label: string; start_date: string; end_date: string; is_current: boolean };
type Year = { year_id: string; year_label: string; is_current: boolean };

export default function AssessmentPage() {
  const [eventModal, setEventModal] = useState(false);
  const [areas, setAreas] = useState<{ id: string; name: string }[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [years, setYears] = useState<Year[]>([]);
  const [eventForm, setEventForm] = useState({
    term_id: "",
    grade_id: "",
    learning_area_id: "",
    assessment_type: "FORMATIVE",
    scoring_mode: "RUBRIC",
    assessment_window: "",
    weighting_profile_id: "",
    max_score: 0,
  });
  const [creating, setCreating] = useState(false);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await api.post("/assessment/events", {
        term_id: eventForm.term_id,
        grade_id: eventForm.grade_id,
        learning_area_id: eventForm.learning_area_id,
        assessment_type: eventForm.assessment_type,
        scoring_mode: eventForm.scoring_mode,
        assessment_window: eventForm.assessment_window,
        weighting_profile_id: eventForm.weighting_profile_id || undefined,
        max_score: eventForm.max_score || undefined,
      });
      toast("Assessment event created — schedule below", { type: "success" });
      setEventModal(false);
      setEventForm({ term_id: "", grade_id: "", learning_area_id: "", assessment_type: "FORMATIVE", scoring_mode: "RUBRIC", assessment_window: "", weighting_profile_id: "", max_score: 0 });
      api.get("/assessment/events").then((r) => setEvents(Array.isArray(r.data) ? r.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create event", { type: "error" });
    } finally {
      setCreating(false);
    }
  };

  const [events, setEvents] = useState<any[]>([]);
  const [results, setResults] = useState<any[]>([]);
  const [learners, setLearners] = useState<{ id: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    Promise.all([
      api.get("/assessment/events"),
      api.get("/assessment/results"),
      api.get("/curriculum/areas"),
      api.get("/learners"),
      api.get("/structure/grades"),
      api.get("/calendar/years"),
    ]).then(([eRes, rRes, aRes, lRes, gRes, yRes]) => {
      setEvents(Array.isArray(eRes.data) ? eRes.data : []);
      setResults(Array.isArray(rRes.data) ? rRes.data : []);
      setAreas(Array.isArray(aRes.data) ? aRes.data.map((a: any) => ({ id: a.area_id, name: a.name })) : []);
      setGrades(Array.isArray(gRes.data) ? gRes.data : []);
      setYears(Array.isArray(yRes.data) ? yRes.data : []);
      const lr: any[] = Array.isArray(lRes.data) ? lRes.data : [];
      setLearners(lr.map((l) => ({
        id: l.learner_id,
        label: `${l.first_name || ""} ${l.last_name || ""}${l.admission_number ? ` (${l.admission_number})` : ""}`.trim() || l.learner_id,
      })));
    }).catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (years.length === 0) return;
    const currentYear = years.find((y) => y.is_current) || years[0];
    api.get(`/calendar/terms?year_id=${currentYear.year_id}`).then((res) => {
      setTerms(Array.isArray(res.data) ? res.data : []);
    }).catch(() => {});
  }, [years]);

  useEffect(() => {
    if (terms.length === 0) return;
    const currentTerm = terms.find((t) => t.is_current) || terms[0];
    setEventForm((prev) => ({ ...prev, term_id: currentTerm.term_id }));
  }, [terms]);

  const learnerName = (id: string) => learners.find((l) => l.id === id)?.label || id || "—";

  const fmtDate = (d: any) => {
    if (!d) return "—";
    const dt = new Date(d);
    return isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  };

  const gradeLabel = (gradeId: string) => grades.find((g) => g.grade_id === gradeId)?.grade_label || gradeId;
  const termLabel = (termId: string) => terms.find((t) => t.term_id === termId)?.term_label || termId;
  const areaName = (areaId: string) => areas.find((a) => a.id === areaId)?.name || areaId;

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 p-4">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-heading">Assessment</h2>
            <Button onClick={() => setEventModal(true)}>
              New Assessment Event
            </Button>
          </div>
          <div className="mb-4 -mt-3">
            <Link to="/teacher/grading" className="text-sm font-medium text-brand-800 hover:underline">
              Enter marks in the rubric grid →
            </Link>
          </div>
          {loading ? (
            <Skeleton rows={5} columns={6} />
          ) : (
            <div className="space-y-6">
              <DataTable
                data={events}
                emptyMessage="No assessment events found"
                columns={[
                  { key: "grade_id", header: "Grade", render: (r) => gradeLabel(r.grade_id) },
                  { key: "learning_area_id", header: "Learning Area", render: (r) => areaName(r.learning_area_id) },
                  { key: "assessment_type", header: "Type" },
                  { key: "scoring_mode", header: "Mode" },
                  { key: "assessment_window", header: "Window", render: (r) => r.assessment_window || "—" },
                  { key: "status", header: "Status" },
                ]}
              />
              <DataTable
                data={results}
                emptyMessage="No assessment results found"
                columns={[
                  { key: "learner_id", header: "Learner", render: (r) => learnerName(r.learner_id) },
                  { key: "learning_area_id", header: "Area", render: (r) => areaName(r.learning_area_id) },
                  { key: "raw_score", header: "Score" },
                  { key: "assigned_grade", header: "Grade" },
                  { key: "assessment_date", header: "Date", render: (r) => fmtDate(r.assessment_date) },
                ]}
              />
            </div>
          )}
          <Dialog open={eventModal} onClose={() => setEventModal(false)} title="New Assessment Event" className="max-w-md">
            <form onSubmit={handleCreateEvent} className="space-y-4">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Term *</span>
                <select
                  required
                  className="input-field"
                  value={eventForm.term_id}
                  onChange={(e) => setEventForm({ ...eventForm, term_id: e.target.value })}
                >
                  <option value="">Select term…</option>
                  {terms.map((t) => (
                    <option key={t.term_id} value={t.term_id}>
                      {t.term_label} ({t.start_date} to {t.end_date})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Grade *</span>
                <select
                  required
                  className="input-field"
                  value={eventForm.grade_id}
                  onChange={(e) => setEventForm({ ...eventForm, grade_id: e.target.value })}
                >
                  <option value="">Select grade…</option>
                  {grades.map((g) => (
                    <option key={g.grade_id} value={g.grade_id}>{g.grade_label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Learning Area *</span>
                <select
                  required
                  className="input-field"
                  value={eventForm.learning_area_id}
                  onChange={(e) => setEventForm({ ...eventForm, learning_area_id: e.target.value })}
                >
                  <option value="">Select area…</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Type *</span>
                  <select
                    required
                    className="input-field"
                    value={eventForm.assessment_type}
                    onChange={(e) => setEventForm({ ...eventForm, assessment_type: e.target.value })}
                  >
                    <option value="FORMATIVE">Formative</option>
                    <option value="SUMMATIVE">Summative</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Mode *</span>
                  <select
                    required
                    className="input-field"
                    value={eventForm.scoring_mode}
                    onChange={(e) => setEventForm({ ...eventForm, scoring_mode: e.target.value })}
                  >
                    <option value="RUBRIC">Rubric</option>
                    <option value="NUMERIC">Numeric</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Assessment Window *</span>
                <input
                  type="date"
                  required
                  className="input-field"
                  value={eventForm.assessment_window}
                  onChange={(e) => setEventForm({ ...eventForm, assessment_window: e.target.value })}
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Weighting Profile (optional)</span>
                  <input
                    type="text"
                    className="input-field font-mono text-xs"
                    value={eventForm.weighting_profile_id}
                    onChange={(e) => setEventForm({ ...eventForm, weighting_profile_id: e.target.value })}
                    placeholder="Weighting profile UUID"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Max Score (optional)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    className="input-field"
                    value={eventForm.max_score}
                    onChange={(e) => setEventForm({ ...eventForm, max_score: parseFloat(e.target.value) || 0 })}
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
                <Button type="button" variant="secondary" onClick={() => setEventModal(false)}>Cancel</Button>
                <Button type="submit" loading={creating}>
                  {creating ? "Creating…" : "Create Event"}
                </Button>
              </div>
            </form>
          </Dialog>
        </div>
      </div>
    </ErrorBoundary>
  );
}
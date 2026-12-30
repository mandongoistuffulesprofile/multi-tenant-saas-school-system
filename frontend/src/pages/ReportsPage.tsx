import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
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
import HelpTip from "../components/atoms/HelpTip";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { formatStatus } from "../lib/status";
import { useToast } from "../components/toast/ToastProvider";

type ReportTemplate = {
  template_id: string;
  tenant_id: string;
  template_name: string;
  template_type: string;
  grade_band: string;
  is_default: boolean;
  is_active: boolean;
  template_config: Record<string, any>;
  created_at: string;
};

const BAND_LABELS: Record<string, string> = {
  PRE_PRIMARY: "Pre-Primary (PP1–PP2)",
  LOWER_PRIMARY: "Lower Primary (G1–G3)",
  UPPER_PRIMARY: "Upper Primary (G4–G6)",
  JUNIOR_SECONDARY: "Junior School (G7–G9)",
};

export default function ReportsPage() {
  const { tenantId } = useAuthStore();
  const reportPrefs = useCustomizationsStore((s) => s.data.report_preferences);
  const loadCustomizations = useCustomizationsStore((s) => s.load);
  const [generating, setGenerating] = useState(false);
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [cards, setCards] = useState<any[]>([]);
  const [terms, setTerms] = useState<{ term_id: string; term_label: string; year_id?: string; is_current?: boolean }[]>([]);
  const [years, setYears] = useState<{ year_id: string; year_label: string }[]>([]);
  const [grades, setGrades] = useState<{ grade_id: string; grade_label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [publishingRunId, setPublishingRunId] = useState("");
  const [publishConfirmRun, setPublishConfirmRun] = useState<any | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<ReportTemplate | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ReportTemplate | null>(null);
  const [templateForm, setTemplateForm] = useState({
    template_name: "",
    template_type: "CBC",
    grade_band: "LOWER_PRIMARY",
    show_aggregate: false,
    show_position: false,
    include_teacher_remarks: true,
    closing_note: "",
    is_default: false,
  });
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [grading, setGrading] = useState<{
    scale: string;
    show_aggregate: boolean;
    show_position: boolean;
    cutoffs?: Record<string, number>;
  }>({
    scale: reportPrefs.default_scale || "AUTO",
    show_aggregate: reportPrefs.show_aggregate,
    show_position: reportPrefs.show_position,
  });
  const [savingGrading, setSavingGrading] = useState(false);
  const { t } = useTranslation();
  const { toast } = useToast();

  const handleGenerateRun = async (termId?: string) => {
    const template = templates.find((tpl) => tpl.is_default) ?? templates[0];
    if (!template) {
      toast("Create a report template first so the system knows which CBC layout to generate.", {
        title: "No template selected",
        type: "error",
      });
      return;
    }
    setGenerating(true);
    try {
      await api.post("/reports/runs", {
        term_id: termId || "current",
        template_id: template.template_id,
      });
      toast(
        `Generated draft report cards using "${template.template_name}". Review them below before clicking Publish.`,
        {
          title: "Report cards generated",
          type: "success",
        },
      );
      const [rRes, cRes] = await Promise.all([
        api.get("/reports/runs"),
        api.get("/reports/cards"),
      ]);
      setRuns(Array.isArray(rRes.data) ? rRes.data : []);
      setCards(Array.isArray(cRes.data) ? cRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to generate report run.", { type: "error" });
    } finally {
      setGenerating(false);
    }
  };

  const loadTemplates = async () => {
    const res = await api.get("/reports/templates");
    setTemplates(Array.isArray(res.data) ? res.data : []);
  };

  useEffect(() => {
    void loadCustomizations(tenantId);
    Promise.all([
      api.get("/reports/templates"),
      api.get("/reports/runs"),
      api.get("/reports/cards"),
      api.get("/calendar/terms").catch(() => ({ data: [] })),
      api.get("/calendar/years").catch(() => ({ data: [] })),
      api.get("/structure/grades").catch(() => ({ data: [] })),
    ])
      .then(([tRes, rRes, cRes, termsRes, yearsRes, gradesRes]) => {
        setTemplates(Array.isArray(tRes.data) ? tRes.data : []);
        setRuns(Array.isArray(rRes.data) ? rRes.data : []);
        setCards(Array.isArray(cRes.data) ? cRes.data : []);
        setTerms(Array.isArray(termsRes.data) ? termsRes.data : []);
        setYears(Array.isArray(yearsRes.data) ? yearsRes.data : []);
        setGrades(Array.isArray(gradesRes.data) ? gradesRes.data : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));

    api
      .get("/grading/settings")
      .then((res) => {
        const cfg = res.data?.config;
        if (cfg) {
          setGrading({
            scale: cfg.scale || "AUTO",
            show_aggregate: cfg.show_aggregate === true,
            show_position: cfg.show_position === true,
            cutoffs: cfg.cutoffs || undefined,
          });
        }
      })
      .catch(() => {});
  }, [tenantId, loadCustomizations]);

  const termLabelFor = (termId?: string) => {
    if (!termId) return "Current Term";
    const found = terms.find((item) => item.term_id === termId);
    if (!found) return termId;
    const yr = years.find((y) => y.year_id === found.year_id)?.year_label;
    return yr ? `${found.term_label} (${yr})` : found.term_label;
  };

  const gradeLabelFor = (gradeId?: string) => {
    if (!gradeId) return "—";
    return grades.find((g) => g.grade_id === gradeId)?.grade_label || gradeId;
  };

  const saveGrading = async () => {
    setSavingGrading(true);
    try {
      const res = await api.patch("/grading/settings", grading);
      const cfg = res.data?.config || grading;
      setGrading({
        scale: cfg.scale || "AUTO",
        show_aggregate: cfg.show_aggregate === true,
        show_position: cfg.show_position === true,
        cutoffs: cfg.cutoffs || grading.cutoffs,
      });
      toast("Saved grading policy. Changes will apply to newly published report runs.", {
        title: "Grading rules saved",
        type: "success",
      });
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save grading rules.", { type: "error" });
    } finally {
      setSavingGrading(false);
    }
  };

  const openCreateTemplate = () => {
    setEditingTemplate(null);
    setTemplateForm({
      template_name: "",
      template_type: "CBC",
      grade_band: "LOWER_PRIMARY",
      show_aggregate: reportPrefs.show_aggregate,
      show_position: reportPrefs.show_position,
      include_teacher_remarks: reportPrefs.auto_teacher_remarks,
      closing_note: reportPrefs.default_closing_note || "",
      is_default: templates.length === 0,
    });
    setTemplateModalOpen(true);
  };

  const openEditTemplate = (tpl: ReportTemplate) => {
    const cfg = tpl.template_config || {};
    setEditingTemplate(tpl);
    setTemplateForm({
      template_name: tpl.template_name,
      template_type: tpl.template_type,
      grade_band: tpl.grade_band,
      show_aggregate: Boolean(cfg.show_aggregate),
      show_position: Boolean(cfg.show_position),
      include_teacher_remarks: cfg.include_teacher_remarks !== false,
      closing_note: typeof cfg.closing_note === "string" ? cfg.closing_note : "",
      is_default: tpl.is_default,
    });
    setTemplateModalOpen(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateForm.template_name.trim() || !templateForm.template_type || !templateForm.grade_band) {
      toast("Enter a template name, assessment type, and grade band.", { type: "error" });
      return;
    }
    setSavingTemplate(true);
    const structuredConfig = {
      ...(editingTemplate?.template_config || {}),
      show_aggregate: templateForm.show_aggregate,
      show_position: templateForm.show_position,
      include_teacher_remarks: templateForm.include_teacher_remarks,
      closing_note: templateForm.closing_note.trim() || undefined,
    };
    try {
      if (editingTemplate) {
        await api.patch(`/reports/templates/${editingTemplate.template_id}`, {
          template_name: templateForm.template_name.trim(),
          grade_band: templateForm.grade_band,
          template_config: structuredConfig,
          is_active: true,
          is_default: templateForm.is_default,
        });
        toast(`Updated layout "${templateForm.template_name.trim()}".`, {
          title: "Template updated",
          type: "success",
        });
      } else {
        await api.post("/reports/templates", {
          template_name: templateForm.template_name.trim(),
          template_type: templateForm.template_type,
          grade_band: templateForm.grade_band,
          template_config: structuredConfig,
          is_default: templateForm.is_default,
        });
        toast(`Created template "${templateForm.template_name.trim()}".`, {
          title: "Template created",
          type: "success",
        });
      }
      setTemplateModalOpen(false);
      setEditingTemplate(null);
      await loadTemplates();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save template.", { type: "error" });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await api.delete(`/reports/templates/${deactivateTarget.template_id}`);
      toast(`"${deactivateTarget.template_name}" is no longer offered for new report runs.`, {
        title: "Template deactivated",
        type: "success",
      });
      setDeactivateTarget(null);
      await loadTemplates();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to deactivate template.", { type: "error" });
    } finally {
      setDeactivating(false);
    }
  };

  const handleSetDefault = async (tpl: ReportTemplate) => {
    try {
      await api.patch(`/reports/templates/${tpl.template_id}`, { is_default: true });
      toast(`"${tpl.template_name}" is now your school's default report card layout.`, {
        title: "Default template updated",
        type: "success",
      });
      await loadTemplates();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to set default template.", { type: "error" });
    }
  };

  const handleConfirmPublishRun = async () => {
    if (!publishConfirmRun) return;
    const id = publishConfirmRun.run_id || publishConfirmRun.id;
    if (!id) return;
    setPublishingRunId(id);
    try {
      const res = await api.post(`/reports/runs/${id}/publish`);
      const count = res.data?.published ?? 0;
      toast(
        `Published ${count} report card(s). Parents can now view and download them on the Parent Portal.`,
        {
          title: publishConfirmRun.status === "PUBLISHED" ? "Correction issued" : "Report cards published",
          type: "success",
        },
      );
      setPublishConfirmRun(null);
      const [rRes, cRes] = await Promise.all([
        api.get("/reports/runs"),
        api.get("/reports/cards"),
      ]);
      setRuns(Array.isArray(rRes.data) ? rRes.data : []);
      setCards(Array.isArray(cRes.data) ? cRes.data : []);
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to publish run.", { type: "error" });
    } finally {
      setPublishingRunId("");
    }
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">{t("reports", { defaultValue: "Reports & Term Cards" })}</h1>
            <p className="text-body">
              Configure CBC grading rules, manage card templates, generate end-of-term batches, and publish signed cards to parents.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={openCreateTemplate}>
              Add Template
            </Button>
            <Button variant="primary" onClick={() => handleGenerateRun()} loading={generating}>
              Generate Report Cards
            </Button>
          </div>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="card p-5">
                <h3 className="text-caption uppercase tracking-wide mb-2">Templates</h3>
                <p className="text-3xl font-bold text-brand-800 tabular-nums">{templates.length}</p>
              </div>
              <div className="card p-5">
                <h3 className="text-caption uppercase tracking-wide mb-2">Batch Runs</h3>
                <p className="text-3xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{runs.length}</p>
              </div>
              <div className="card p-5">
                <h3 className="text-caption uppercase tracking-wide mb-2">Report Cards</h3>
                <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">{cards.length}</p>
              </div>
            </div>

            <div className="card p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Grading &amp; Report Card Policy</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Applied when a report batch is published. Previously published cards stay locked for audit.
                  </p>
                </div>
                <Button variant="primary" size="sm" onClick={saveGrading} loading={savingGrading}>
                  Save Policy
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                <FormField label="Performance Scale" helper="KNEC CBC uses 4-band in early years and 8-point from Grade 4 upwards.">
                  <select
                    className="input-field"
                    value={grading.scale}
                    onChange={(e) => setGrading({ ...grading, scale: e.target.value })}
                  >
                    <option value="AUTO">Automatic (4-band PP1–G3, 8-point G4–G9)</option>
                    <option value="FOUR_BAND">4-band for all grades (EE–BE)</option>
                    <option value="EIGHT_POINT">8-point for all grades (EE1–BE2)</option>
                  </select>
                </FormField>
                <label className="text-sm flex items-start gap-2.5 pt-6 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-700"
                    checked={grading.show_aggregate}
                    onChange={(e) => setGrading({ ...grading, show_aggregate: e.target.checked })}
                  />
                  <span>
                    <span className="block font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">Show aggregate summary</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">Adds total, percentage, and overall band to each card.</span>
                  </span>
                </label>
                <label className="text-sm flex items-start gap-2.5 pt-6 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-700"
                    checked={grading.show_position}
                    onChange={(e) => setGrading({ ...grading, show_position: e.target.checked })}
                  />
                  <span>
                    <span className="block font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">Show class position</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">Ranks learners within the batch (off by default for CBC).</span>
                  </span>
                </label>
              </div>
            </div>

            <div className="card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Report Templates</h2>
                <Button variant="secondary" size="sm" onClick={openCreateTemplate}>
                  Add Template
                </Button>
              </div>
              {templates.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No templates yet — add a CBC template to start generating end-of-term cards.
                </p>
              ) : (
                <DataTable
                  data={templates}
                  emptyMessage="No templates"
                  columns={[
                    { key: "template_name", header: "Template Name" },
                    {
                      key: "template_type",
                      header: "Type",
                      render: (r) => <Badge variant="info">{r.template_type}</Badge>,
                    },
                    {
                      key: "grade_band",
                      header: "Grade Band",
                      render: (r) => BAND_LABELS[r.grade_band] || r.grade_band,
                    },
                    {
                      key: "is_default",
                      header: "Default",
                      render: (r) =>
                        r.is_default ? (
                          <Badge variant="success">Default</Badge>
                        ) : (
                          <button
                            type="button"
                            className="text-xs font-medium text-brand-800 hover:underline"
                            onClick={() => handleSetDefault(r)}
                          >
                            Set Default
                          </button>
                        ),
                    },
                    {
                      key: "is_active",
                      header: "Status",
                      render: (r) => (
                        <Badge variant={r.is_active ? "success" : "default"}>
                          {r.is_active ? "Active" : "Inactive"}
                        </Badge>
                      ),
                    },
                    {
                      key: "actions",
                      header: "Actions",
                      render: (r) => (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                            onClick={() => openEditTemplate(r)}
                          >
                            Edit
                          </button>
                          {r.is_active && (
                            <button
                              type="button"
                              className="px-2 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                              onClick={() => setDeactivateTarget(r)}
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      ),
                    },
                  ]}
                />
              )}
            </div>

            <div className="card p-6 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Report Generation Runs</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Draft runs can be previewed before publishing. Publishing sends final cards to the Parent Portal.
                </p>
              </div>
              {runs.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No runs yet — click Generate Report Cards above to create your first batch.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
                        <th className="pb-2">Run</th>
                        <th className="pb-2">Term</th>
                        <th className="pb-2">Status</th>
                        <th className="pb-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runs.map((run: any) => {
                        const runId = run.run_id || run.id;
                        return (
                          <tr key={runId} className="border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
                            <td className="py-2.5 font-mono text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{String(runId).slice(0, 8)}</td>
                            <td className="py-2.5 text-slate-900 dark:text-slate-100 dark:text-slate-50">{termLabelFor(run.term_id || run.academic_year_id)}</td>
                            <td className="py-2.5">
                              <Badge variant={run.status === "PUBLISHED" ? "success" : "warning"}>
                                {run.status || "DRAFT"}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-right">
                              {run.status === "PUBLISHED" ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={publishingRunId !== ""}
                                  onClick={() => setPublishConfirmRun(run)}
                                  title="Creates revision N+1 with updated marks and national bands"
                                >
                                  Issue Correction
                                </Button>
                              ) : (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={publishingRunId !== ""}
                                  onClick={() => setPublishConfirmRun(run)}
                                >
                                  Publish to Parents
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Generated Learner Cards</h2>
              <DataTable
                data={cards}
                emptyMessage="No report cards generated yet."
                columns={[
                  { key: "card_number", header: "Card No." },
                  { key: "learner_id", header: "Learner", render: (r) => r.learner_name || r.learner_id },
                  { key: "grade_id", header: "Grade", render: (r) => gradeLabelFor(r.grade_id) },
                  {
                    key: "status",
                    header: "Status",
                    render: (r) => (
                      <Badge variant={r.status === "PUBLISHED" ? "success" : "default"}>
                        {formatStatus(r.status)}
                      </Badge>
                    ),
                  },
                  {
                    key: "percentage",
                    header: "Score %",
                    render: (r) => (
                      <span className="tabular-nums">
                        {r.percentage != null ? `${r.percentage}%` : "—"}
                      </span>
                    ),
                  },
                  {
                    key: "action",
                    header: "Action",
                    sortable: false,
                    render: (r) =>
                      r.card_id ? (
                        <Link
                          to={`/reports/cards/${r.card_id}/print`}
                          className="text-brand-800 hover:underline font-medium text-sm"
                        >
                          View / Print
                        </Link>
                      ) : (
                        "—"
                      ),
                  },
                ]}
              />
            </div>
          </>
        )}

        <Dialog
          open={templateModalOpen}
          onClose={() => {
            setTemplateModalOpen(false);
            setEditingTemplate(null);
          }}
          title={editingTemplate ? "Edit Report Template" : "Create Report Template"}
          className="max-w-xl"
        >
          <form onSubmit={handleSaveTemplate} className="space-y-4">
            <FormField
              label={
                <span className="inline-flex items-center gap-1">
                  Template Name
                  <HelpTip text="e.g. CBC Upper Primary Term 1, KPSEA Readiness Report" />
                </span>
              }
              required
            >
              <Input
                required
                placeholder="e.g. CBC Term 1 Report Card"
                value={templateForm.template_name}
                onChange={(e) => setTemplateForm({ ...templateForm, template_name: e.target.value })}
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Assessment Format" required>
                <select
                  required
                  className="input-field"
                  value={templateForm.template_type}
                  onChange={(e) => setTemplateForm({ ...templateForm, template_type: e.target.value })}
                >
                  <option value="CBC">CBC Termly Report</option>
                  <option value="KPSEA">KPSEA Mock / Readiness</option>
                  <option value="KJSEA">KJSEA Mock / Readiness</option>
                  <option value="CUSTOM">Custom School Format</option>
                </select>
              </FormField>
              <FormField label="Grade Band" required>
                <select
                  required
                  className="input-field"
                  value={templateForm.grade_band}
                  onChange={(e) => setTemplateForm({ ...templateForm, grade_band: e.target.value })}
                >
                  <option value="PRE_PRIMARY">Pre-Primary (PP1–PP2)</option>
                  <option value="LOWER_PRIMARY">Lower Primary (G1–G3)</option>
                  <option value="UPPER_PRIMARY">Upper Primary (G4–G6)</option>
                  <option value="JUNIOR_SECONDARY">Junior School (G7–G9)</option>
                </select>
              </FormField>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                Card Sections &amp; Options
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={templateForm.include_teacher_remarks}
                  onChange={(e) =>
                    setTemplateForm({ ...templateForm, include_teacher_remarks: e.target.checked })
                  }
                />
                <span>Include Class Teacher &amp; Head Teacher remarks block</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={templateForm.show_aggregate}
                  onChange={(e) => setTemplateForm({ ...templateForm, show_aggregate: e.target.checked })}
                />
                <span>Include total points / percentage summary</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={templateForm.show_position}
                  onChange={(e) => setTemplateForm({ ...templateForm, show_position: e.target.checked })}
                />
                <span>Display stream rank / position</span>
              </label>
            </div>

            <FormField label="Default Footer / Closing Note" helper="Printed at the bottom of every card generated from this template.">
              <textarea
                rows={2}
                className="input-field"
                value={templateForm.closing_note}
                onChange={(e) => setTemplateForm({ ...templateForm, closing_note: e.target.value })}
                placeholder="e.g. School closes on Friday. Next term opens on Monday 5th May."
              />
            </FormField>

            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={templateForm.is_default}
                onChange={(e) => setTemplateForm({ ...templateForm, is_default: e.target.checked })}
              />
              <span>Set as default template for new report generation runs</span>
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setTemplateModalOpen(false);
                  setEditingTemplate(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingTemplate}>
                {editingTemplate ? "Update Template" : "Create Template"}
              </Button>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={deactivateTarget !== null}
          onClose={() => setDeactivateTarget(null)}
          onConfirm={handleConfirmDeactivate}
          loading={deactivating}
          variant="warning"
          title={
            deactivateTarget ? `Deactivate template "${deactivateTarget.template_name}"?` : "Deactivate template?"
          }
          description="This template will be hidden from future report card runs."
          consequence="Already generated report cards remain printable and visible to parents; only future runs stop using this template."
          confirmLabel="Deactivate Template"
        />

        <ConfirmDialog
          open={publishConfirmRun !== null}
          onClose={() => setPublishConfirmRun(null)}
          onConfirm={handleConfirmPublishRun}
          loading={publishingRunId !== ""}
          variant={publishConfirmRun?.status === "PUBLISHED" ? "warning" : "primary"}
          title={
            publishConfirmRun?.status === "PUBLISHED"
              ? "Issue corrected report card revision?"
              : "Publish report cards to Parent Portal?"
          }
          description={
            publishConfirmRun
              ? `Batch ${String(publishConfirmRun.run_id || publishConfirmRun.id).slice(0, 8)} (${termLabelFor(publishConfirmRun.term_id || publishConfirmRun.academic_year_id)}).`
              : ""
          }
          consequence={
            publishConfirmRun?.status === "PUBLISHED"
              ? "This creates revision N+1 with the latest assessment marks and updates the cards visible to parents."
              : "All guardians will immediately see and be able to download their children's report cards on the Parent Portal."
          }
          confirmLabel={
            publishConfirmRun?.status === "PUBLISHED" ? "Issue Correction" : "Publish Now"
          }
        />
      </div>
    </ErrorBoundary>
  );
}
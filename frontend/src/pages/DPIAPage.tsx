import { useState, useEffect } from "react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import ComplianceTabs from "../components/organisms/ComplianceTabs";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import { Plus } from "lucide-react";

type DPIA = {
  dpia_id: string;
  tenant_id: string;
  processing_activity: string;
  description: string;
  risk_level: string;
  mitigation_measures: string | null;
  status: string;
  assessed_by: string | null;
  review_date: string | null;
  created_at: string;
  updated_at: string;
};

const RISK_OPTIONS = ["LOW", "MEDIUM", "HIGH"];

export default function DPIAPage() {
  const [dpias, setDPIAs] = useState<DPIA[]>([]);
  const [loading, setLoading] = useState(true);
  const [dpiaModal, setDPIAModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const [dpiaForm, setDPIAForm] = useState({
    processing_activity: "",
    description: "",
    risk_level: "LOW",
    mitigation_measures: "",
    review_date: "",
  });

  const resetForm = () => {
    setDPIAForm({
      processing_activity: "",
      description: "",
      risk_level: "LOW",
      mitigation_measures: "",
      review_date: "",
    });
  };

  const loadDPIAs = () => {
    api
      .get<DPIA[]>("/compliance/dpia")
      .then((res) => setDPIAs(res.data || []))
      .catch(() => setDPIAs([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDPIAs();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/compliance/dpia", {
        processing_activity: dpiaForm.processing_activity,
        description: dpiaForm.description,
        risk_level: dpiaForm.risk_level,
        mitigation_measures: dpiaForm.mitigation_measures || undefined,
        review_date: dpiaForm.review_date || undefined,
      });
      toast("DPIA created", { type: "success" });
      setDPIAModal(false);
      resetForm();
      loadDPIAs();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create DPIA", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    resetForm();
    setDPIAModal(true);
  };

  const riskBadge = (risk: string) => {
    const cls =
      risk === "HIGH"
        ? "border-red-200 bg-red-50 text-red-800"
        : risk === "MEDIUM"
          ? "border-amber-200 bg-amber-50 text-amber-800"
          : "border-emerald-200 bg-emerald-50 text-emerald-800";
    return <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>{risk}</span>;
  };

  const fmtDate = (d: string | null) => {
    if (!d) return "—";
    const dt = new Date(d);
    return isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-display">Data Protection Impact Assessments</h1>
            <p className="mt-1 text-sm text-slate-600">
              Document high-risk processing activities, mitigation controls, and review schedules.
            </p>
          </div>
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add DPIA
          </Button>
        </div>

        <ComplianceTabs />

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <DataTable
            data={dpias}
            searchable
            searchPlaceholder="Search assessments…"
            emptyMessage="No DPIAs recorded"
            columns={[
              { key: "processing_activity", header: "Processing Activity" },
              { key: "risk_level", header: "Risk Level", render: (r) => riskBadge(r.risk_level) },
              { key: "status", header: "Status" },
              { key: "review_date", header: "Review Date", render: (r) => fmtDate(r.review_date) },
              { key: "created_at", header: "Created", render: (r) => fmtDate(r.created_at) },
            ]}
          />
        )}

        <Dialog
          open={dpiaModal}
          onClose={() => {
            setDPIAModal(false);
            resetForm();
          }}
          title="Add DPIA"
          className="max-w-xl"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">Processing Activity *</span>
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g. Automated learner profiling for admissions"
                value={dpiaForm.processing_activity}
                onChange={(e) => setDPIAForm({ ...dpiaForm, processing_activity: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">Description *</span>
              <textarea
                required
                rows={4}
                className="input-field"
                placeholder="Describe the processing activity, data involved, and purpose..."
                value={dpiaForm.description}
                onChange={(e) => setDPIAForm({ ...dpiaForm, description: e.target.value })}
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">Risk Level *</span>
                <select
                  required
                  className="input-field"
                  value={dpiaForm.risk_level}
                  onChange={(e) => setDPIAForm({ ...dpiaForm, risk_level: e.target.value })}
                >
                  {RISK_OPTIONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">Review Date (optional)</span>
                <input
                  type="date"
                  className="input-field"
                  value={dpiaForm.review_date}
                  onChange={(e) => setDPIAForm({ ...dpiaForm, review_date: e.target.value })}
                />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">Mitigation Measures</span>
              <textarea
                rows={3}
                className="input-field"
                placeholder="Technical and organizational measures to reduce risk..."
                value={dpiaForm.mitigation_measures}
                onChange={(e) => setDPIAForm({ ...dpiaForm, mitigation_measures: e.target.value })}
              />
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setDPIAModal(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {saving ? "Saving…" : "Create"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
import { useState, useEffect } from "react";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import ComplianceTabs from "../components/organisms/ComplianceTabs";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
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
      .then((res) => setDPIAs(Array.isArray(res.data) ? res.data : []))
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
        processing_activity: dpiaForm.processing_activity.trim(),
        description: dpiaForm.description.trim(),
        risk_level: dpiaForm.risk_level,
        status: "ACTIVE",
        mitigation_measures: dpiaForm.mitigation_measures.trim() || undefined,
        review_date: dpiaForm.review_date || undefined,
      });
      toast("Impact assessment saved to your school's Kenya Data Protection Act compliance file.", {
        title: "DPIA recorded",
        type: "success",
      });
      setDPIAModal(false);
      resetForm();
      loadDPIAs();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save DPIA.", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    resetForm();
    setDPIAModal(true);
  };

  const riskBadge = (risk: string) => (
    <Badge variant={risk === "HIGH" ? "danger" : risk === "MEDIUM" ? "warning" : "success"}>{risk}</Badge>
  );

  const fmtDate = (d: string | null) => {
    if (!d) return "—";
    const dt = new Date(d);
    return isNaN(dt.getTime())
      ? d
      : dt.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-display">Data Protection Impact Assessments</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Document safeguards for high-impact school workflows (e.g. gate RFID/biometrics, health notes, or parent portals) under Kenya DPA Sec. 31.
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
            syncUrl
            searchPlaceholder="Search assessments…"
            emptyMessage="No DPIAs recorded yet."
            columns={[
              { key: "processing_activity", header: "Processing Activity" },
              { key: "risk_level", header: "Risk Level", render: (r) => riskBadge(r.risk_level) },
              {
                key: "status",
                header: "Status",
                render: (r) => <Badge variant="info">{r.status || "ACTIVE"}</Badge>,
              },
              { key: "review_date", header: "Next Review", render: (r) => fmtDate(r.review_date) },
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
          title="Add Data Protection Impact Assessment"
          className="max-w-xl"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField
              label="Processing Activity"
              required
              helper="Name the workflow or tool processing learner or parent personal data."
            >
              <Input
                required
                placeholder="e.g. Gate RFID arrival SMS alerts to parents"
                value={dpiaForm.processing_activity}
                onChange={(e) => setDPIAForm({ ...dpiaForm, processing_activity: e.target.value })}
              />
            </FormField>

            <FormField label="Scope & Purpose" required>
              <textarea
                required
                rows={4}
                className="input-field"
                placeholder="Explain what personal data is collected, who can view it, and why it is necessary for school operations…"
                value={dpiaForm.description}
                onChange={(e) => setDPIAForm({ ...dpiaForm, description: e.target.value })}
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Risk Level" required>
                <select
                  required
                  className="input-field"
                  value={dpiaForm.risk_level}
                  onChange={(e) => setDPIAForm({ ...dpiaForm, risk_level: e.target.value })}
                >
                  {RISK_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Scheduled Review Date">
                <Input
                  type="date"
                  value={dpiaForm.review_date}
                  onChange={(e) => setDPIAForm({ ...dpiaForm, review_date: e.target.value })}
                />
              </FormField>
            </div>

            <FormField
              label="Mitigation Safeguards"
              helper="How is access restricted, encrypted, or consented to by parents?"
            >
              <textarea
                rows={3}
                className="input-field"
                placeholder="e.g. Gate tablets locked to kiosk PIN; parent phone numbers masked; consent notice signed at admission."
                value={dpiaForm.mitigation_measures}
                onChange={(e) => setDPIAForm({ ...dpiaForm, mitigation_measures: e.target.value })}
              />
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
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
                Save DPIA
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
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

type Breach = {
  breach_id: string;
  tenant_id: string;
  breach_title: string;
  description: string;
  discovered_at: string;
  reported_to_authority: boolean;
  severity: string;
  status: string;
  affected_count: number;
  resolution_notes: string | null;
  reported_by: string | null;
  created_at: string;
  updated_at: string;
};

const STATUS_OPTIONS = ["OPEN", "INVESTIGATING", "CONTAINED", "CLOSED"];
const SEVERITY_OPTIONS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

export default function BreachRegisterPage() {
  const [breaches, setBreaches] = useState<Breach[]>([]);
  const [loading, setLoading] = useState(true);
  const [breachModal, setBreachModal] = useState(false);
  const [editingBreach, setEditingBreach] = useState<Breach | null>(null);
  const [saving, setSaving] = useState(false);
  const [breachForm, setBreachForm] = useState({
    breach_title: "",
    description: "",
    discovered_at: "",
    severity: "LOW",
    affected_count: 0,
    status: "OPEN",
    resolution_notes: "",
    reported_to_authority: false,
  });
  const { toast } = useToast();

  const resetForm = () => {
    setBreachForm({
      breach_title: "",
      description: "",
      discovered_at: "",
      severity: "LOW",
      affected_count: 0,
      status: "OPEN",
      resolution_notes: "",
      reported_to_authority: false,
    });
    setEditingBreach(null);
  };

  const loadBreaches = () => {
    api
      .get<Breach[]>("/compliance/breach-register")
      .then((res) => setBreaches(res.data || []))
      .catch(() => setBreaches([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadBreaches();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/compliance/breach-register", {
        breach_title: breachForm.breach_title,
        description: breachForm.description,
        discovered_at: breachForm.discovered_at,
        severity: breachForm.severity,
        affected_data_subjects: breachForm.affected_count,
      });
      toast("Breach recorded", { type: "success" });
      setBreachModal(false);
      resetForm();
      loadBreaches();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create breach", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBreach) return;
    setSaving(true);
    try {
      await api.patch(`/compliance/breach-register/${editingBreach.breach_id}`, {
        status: breachForm.status,
        severity: breachForm.severity,
        resolution_notes: breachForm.resolution_notes || undefined,
        reported_to_authority: breachForm.reported_to_authority,
      });
      toast("Breach updated", { type: "success" });
      setBreachModal(false);
      resetForm();
      loadBreaches();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to update breach", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    resetForm();
    setBreachModal(true);
  };

  const openEditModal = (breach: Breach) => {
    setBreachForm({
      breach_title: breach.breach_title,
      description: breach.description,
      discovered_at: breach.discovered_at.slice(0, 10),
      severity: breach.severity,
      affected_count: breach.affected_count,
      status: breach.status,
      resolution_notes: breach.resolution_notes || "",
      reported_to_authority: breach.reported_to_authority,
    });
    setEditingBreach(breach);
    setBreachModal(true);
  };

  const severityBadge = (severity: string) => {
    const cls =
      severity === "CRITICAL"
        ? "border-red-200 bg-red-50 text-red-800"
        : severity === "HIGH"
          ? "border-orange-200 bg-orange-50 text-orange-800"
          : severity === "MEDIUM"
            ? "border-amber-200 bg-amber-50 text-amber-800"
            : "border-emerald-200 bg-emerald-50 text-emerald-800";
    return <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>{severity}</span>;
  };

  const statusBadge = (status: string) => {
    const cls =
      status === "CLOSED"
        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
        : status === "CONTAINED"
          ? "border-sky-200 bg-sky-50 text-sky-800"
          : status === "INVESTIGATING"
            ? "border-amber-200 bg-amber-50 text-amber-800"
            : "border-red-200 bg-red-50 text-red-800";
    return <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>{status}</span>;
  };

  const fmtDate = (d: string) => {
    if (!d) return "—";
    const dt = new Date(d);
    return isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-display">Breach Register</h1>
            <p className="mt-1 text-sm text-slate-600">
              Track security incidents, affected subjects, and ODPC 72-hour notifications.
            </p>
          </div>
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Record Breach
          </Button>
        </div>

        <ComplianceTabs />

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <DataTable
            data={breaches}
            searchable
            searchPlaceholder="Search incidents…"
            emptyMessage="No breaches recorded"
            columns={[
              {
                key: "breach_id",
                header: "Breach ID",
                render: (r) => <span className="font-mono text-xs text-slate-600">{r.breach_id.slice(0, 8)}…</span>,
              },
              { key: "breach_title", header: "Title" },
              { key: "severity", header: "Severity", render: (r) => severityBadge(r.severity) },
              { key: "status", header: "Status", render: (r) => statusBadge(r.status) },
              { key: "discovered_at", header: "Discovered", render: (r) => fmtDate(r.discovered_at) },
              { key: "affected_count", header: "Affected" },
              { key: "reported_to_authority", header: "Reported", render: (r) => (r.reported_to_authority ? "Yes" : "No") },
              {
                key: "actions",
                header: "Actions",
                render: (r) => (
                  <button
                    type="button"
                    className="text-sm font-medium text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 rounded"
                    onClick={() => openEditModal(r)}
                  >
                    Edit
                  </button>
                ),
              },
            ]}
          />
        )}

        <Dialog
          open={breachModal}
          onClose={() => {
            setBreachModal(false);
            resetForm();
          }}
          title={editingBreach ? "Edit Breach" : "Record Breach"}
          className="max-w-xl"
        >
          <form onSubmit={editingBreach ? handleUpdate : handleCreate} className="space-y-4">
            {!editingBreach && (
              <>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700">Breach Title *</span>
                  <input
                    type="text"
                    required
                    className="input-field"
                    placeholder="e.g. Unauthorized access to learner records"
                    value={breachForm.breach_title}
                    onChange={(e) => setBreachForm({ ...breachForm, breach_title: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700">Description *</span>
                  <textarea
                    required
                    rows={3}
                    className="input-field"
                    placeholder="Details of the breach..."
                    value={breachForm.description}
                    onChange={(e) => setBreachForm({ ...breachForm, description: e.target.value })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700">Discovered At *</span>
                  <input
                    type="date"
                    required
                    className="input-field"
                    value={breachForm.discovered_at}
                    onChange={(e) => setBreachForm({ ...breachForm, discovered_at: e.target.value })}
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Severity *</span>
                    <select
                      required
                      className="input-field"
                      value={breachForm.severity}
                      onChange={(e) => setBreachForm({ ...breachForm, severity: e.target.value })}
                    >
                      {SEVERITY_OPTIONS.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Affected Data Subjects</span>
                    <input
                      type="number"
                      min="0"
                      className="input-field"
                      value={breachForm.affected_count}
                      onChange={(e) => setBreachForm({ ...breachForm, affected_count: parseInt(e.target.value) || 0 })}
                    />
                  </label>
                </div>
              </>
            )}
            {editingBreach && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Status *</span>
                    <select
                      required
                      className="input-field"
                      value={breachForm.status}
                      onChange={(e) => setBreachForm({ ...breachForm, status: e.target.value })}
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Severity *</span>
                    <select
                      required
                      className="input-field"
                      value={breachForm.severity}
                      onChange={(e) => setBreachForm({ ...breachForm, severity: e.target.value })}
                    >
                      {SEVERITY_OPTIONS.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700">Resolution Notes</span>
                  <textarea
                    rows={3}
                    className="input-field"
                    placeholder="Resolution details..."
                    value={breachForm.resolution_notes}
                    onChange={(e) => setBreachForm({ ...breachForm, resolution_notes: e.target.value })}
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                    checked={breachForm.reported_to_authority}
                    onChange={(e) => setBreachForm({ ...breachForm, reported_to_authority: e.target.checked })}
                  />
                  <span>Reported to Authority (ODPC)</span>
                </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setBreachModal(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {saving ? "Saving…" : editingBreach ? "Update" : "Create"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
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

type Breach = {
  breach_id: string;
  tenant_id: string;
  breach_title: string;
  description: string;
  discovered_at: string;
  reported_to_authority: boolean;
  severity: string;
  status: string;
  affected_count?: number;
  affected_data_subjects?: number;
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
  const todayStr = () => new Date().toISOString().slice(0, 10);
  const [breachForm, setBreachForm] = useState({
    breach_title: "",
    description: "",
    discovered_at: todayStr(),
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
      discovered_at: todayStr(),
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
      .then((res) => setBreaches(Array.isArray(res.data) ? res.data : []))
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
        breach_title: breachForm.breach_title.trim(),
        description: breachForm.description.trim(),
        discovered_at: breachForm.discovered_at,
        severity: breachForm.severity,
        affected_count: breachForm.affected_count,
        affected_data_subjects: breachForm.affected_count,
      });
      toast(
        breachForm.severity === "HIGH" || breachForm.severity === "CRITICAL"
          ? "High-severity incident logged. Remember Kenya ODPC requires notification within 72 hours."
          : "Incident logged in the compliance register.",
        {
          title: "Breach recorded",
          type: "success",
        },
      );
      setBreachModal(false);
      resetForm();
      loadBreaches();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to record breach.", { type: "error" });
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
      toast(`Incident status updated to ${breachForm.status}.`, {
        title: "Breach updated",
        type: "success",
      });
      setBreachModal(false);
      resetForm();
      loadBreaches();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to update breach.", { type: "error" });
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
      discovered_at: (breach.discovered_at || "").slice(0, 10) || todayStr(),
      severity: breach.severity,
      affected_count: breach.affected_count ?? breach.affected_data_subjects ?? 0,
      status: breach.status,
      resolution_notes: breach.resolution_notes || "",
      reported_to_authority: Boolean(breach.reported_to_authority),
    });
    setEditingBreach(breach);
    setBreachModal(true);
  };

  const severityBadge = (severity: string) => (
    <Badge
      variant={
        severity === "CRITICAL" || severity === "HIGH"
          ? "danger"
          : severity === "MEDIUM"
            ? "warning"
            : "success"
      }
    >
      {severity}
    </Badge>
  );

  const statusBadge = (status: string) => (
    <Badge
      variant={
        status === "CLOSED"
          ? "success"
          : status === "CONTAINED"
            ? "info"
            : status === "INVESTIGATING"
              ? "warning"
              : "danger"
      }
    >
      {status}
    </Badge>
  );

  const fmtDate = (d: string) => {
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
            <h1 className="text-display">Breach Register</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Log security incidents, track affected learners/parents, and record Kenya ODPC 72-hour notifications.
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
            syncUrl
            searchPlaceholder="Search incidents…"
            emptyMessage="No security or data breaches recorded."
            columns={[
              {
                key: "breach_id",
                header: "Ref",
                render: (r) => <span className="font-mono text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{r.breach_id.slice(0, 8)}…</span>,
              },
              { key: "breach_title", header: "Incident Title" },
              { key: "severity", header: "Severity", render: (r) => severityBadge(r.severity) },
              { key: "status", header: "Status", render: (r) => statusBadge(r.status) },
              { key: "discovered_at", header: "Discovered", render: (r) => fmtDate(r.discovered_at) },
              {
                key: "affected_count",
                header: "Affected",
                render: (r) => (
                  <span className="tabular-nums">{r.affected_count ?? r.affected_data_subjects ?? 0}</span>
                ),
              },
              {
                key: "reported_to_authority",
                header: "ODPC Reported",
                render: (r) => (r.reported_to_authority ? "Yes" : "No"),
              },
              {
                key: "actions",
                header: "Actions",
                render: (r) => (
                  <button
                    type="button"
                    className="text-sm font-medium text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 rounded"
                    onClick={() => openEditModal(r)}
                  >
                    Update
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
          title={editingBreach ? "Update Incident Status" : "Record Security / Data Incident"}
          className="max-w-xl"
        >
          <form onSubmit={editingBreach ? handleUpdate : handleCreate} className="space-y-4">
            {!editingBreach && (
              <>
                <FormField label="Incident Title" required>
                  <Input
                    required
                    placeholder="e.g. Lost staff laptop containing term markbooks"
                    value={breachForm.breach_title}
                    onChange={(e) => setBreachForm({ ...breachForm, breach_title: e.target.value })}
                  />
                </FormField>
                <FormField label="Description" required>
                  <textarea
                    required
                    rows={3}
                    className="input-field"
                    placeholder="Describe what happened, which systems or paper files were affected, and initial containment steps…"
                    value={breachForm.description}
                    onChange={(e) => setBreachForm({ ...breachForm, description: e.target.value })}
                  />
                </FormField>
                <FormField label="Date Discovered" required helper="Starts the 72-hour ODPC assessment window.">
                  <Input
                    type="date"
                    required
                    value={breachForm.discovered_at}
                    onChange={(e) => setBreachForm({ ...breachForm, discovered_at: e.target.value })}
                  />
                </FormField>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="Severity" required>
                    <select
                      required
                      className="input-field"
                      value={breachForm.severity}
                      onChange={(e) => setBreachForm({ ...breachForm, severity: e.target.value })}
                    >
                      {SEVERITY_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Estimated People Affected">
                    <Input
                      type="number"
                      min="0"
                      value={breachForm.affected_count}
                      onChange={(e) =>
                        setBreachForm({ ...breachForm, affected_count: parseInt(e.target.value, 10) || 0 })
                      }
                    />
                  </FormField>
                </div>
              </>
            )}

            {editingBreach && (
              <>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{editingBreach.breach_title}</div>
                  <div className="mt-0.5 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{editingBreach.description}</div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="Investigation Status" required>
                    <select
                      required
                      className="input-field"
                      value={breachForm.status}
                      onChange={(e) => setBreachForm({ ...breachForm, status: e.target.value })}
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Severity" required>
                    <select
                      required
                      className="input-field"
                      value={breachForm.severity}
                      onChange={(e) => setBreachForm({ ...breachForm, severity: e.target.value })}
                    >
                      {SEVERITY_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <FormField label="Resolution & Containment Notes">
                  <textarea
                    rows={3}
                    className="input-field"
                    placeholder="Document password resets, device wipe, or parent notification steps taken…"
                    value={breachForm.resolution_notes}
                    onChange={(e) => setBreachForm({ ...breachForm, resolution_notes: e.target.value })}
                  />
                </FormField>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                    checked={breachForm.reported_to_authority}
                    onChange={(e) =>
                      setBreachForm({ ...breachForm, reported_to_authority: e.target.checked })
                    }
                  />
                  <span>Reported to Kenya ODPC (Office of the Data Protection Commissioner)</span>
                </label>
              </>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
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
                {editingBreach ? "Update Incident" : "Record Incident"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
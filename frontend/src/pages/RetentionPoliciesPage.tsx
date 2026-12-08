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

type RetentionPolicy = {
  policy_id: string;
  tenant_id: string;
  resource_type: string;
  retention_days: number;
  action_after_retention: string;
  is_active: boolean;
};

const ACTION_OPTIONS = ["DELETE", "ARCHIVE", "ANONYMIZE"];

export default function RetentionPoliciesPage() {
  const [policies, setPolicies] = useState<RetentionPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [policyModal, setPolicyModal] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<RetentionPolicy | null>(null);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const [policyForm, setPolicyForm] = useState({
    resource_type: "",
    retention_days: 365,
    action_after_retention: "ARCHIVE",
    is_active: true,
  });

  const resetForm = () => {
    setPolicyForm({
      resource_type: "",
      retention_days: 365,
      action_after_retention: "ARCHIVE",
      is_active: true,
    });
    setEditingPolicy(null);
  };

  const loadPolicies = () => {
    api
      .get<RetentionPolicy[]>("/compliance/retention-policies")
      .then((res) => setPolicies(res.data || []))
      .catch(() => setPolicies([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadPolicies();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/compliance/retention-policies", {
        resource_type: policyForm.resource_type,
        retention_days: policyForm.retention_days,
        action_after_retention: policyForm.action_after_retention,
        is_active: policyForm.is_active,
      });
      toast(editingPolicy ? "Retention policy updated" : "Retention policy created", { type: "success" });
      setPolicyModal(false);
      resetForm();
      loadPolicies();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save policy", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    resetForm();
    setPolicyModal(true);
  };

  const openEditModal = (policy: RetentionPolicy) => {
    setPolicyForm({
      resource_type: policy.resource_type,
      retention_days: policy.retention_days,
      action_after_retention: policy.action_after_retention,
      is_active: policy.is_active,
    });
    setEditingPolicy(policy);
    setPolicyModal(true);
  };

  const statusBadge = (isActive: boolean) =>
    isActive ? (
      <span className="inline-flex rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
        Active
      </span>
    ) : (
      <span className="inline-flex rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
        Inactive
      </span>
    );

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-display">Retention Policies</h1>
            <p className="mt-1 text-sm text-slate-600">
              Define data lifecycle windows and automated archival or anonymization rules.
            </p>
          </div>
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Retention Policy
          </Button>
        </div>

        <ComplianceTabs />

        {loading ? (
          <Skeleton rows={5} columns={4} />
        ) : (
          <DataTable
            data={policies}
            searchable
            searchPlaceholder="Search retention policies…"
            emptyMessage="No retention policies configured"
            columns={[
              {
                key: "resource_type",
                header: "Resource Type",
                render: (r) => <span className="font-mono text-xs text-slate-800">{r.resource_type}</span>,
              },
              { key: "retention_days", header: "Retention (days)" },
              { key: "action_after_retention", header: "Action After Retention" },
              { key: "is_active", header: "Status", render: (r) => statusBadge(r.is_active) },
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
          open={policyModal}
          onClose={() => {
            setPolicyModal(false);
            resetForm();
          }}
          title={editingPolicy ? "Edit Retention Policy" : "Add Retention Policy"}
          className="max-w-md"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            {!editingPolicy && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">Resource Type *</span>
                <input
                  type="text"
                  required
                  className="input-field font-mono"
                  placeholder="e.g. LEARNER_RECORDS, ATTENDANCE_LOGS"
                  value={policyForm.resource_type}
                  onChange={(e) => setPolicyForm({ ...policyForm, resource_type: e.target.value })}
                />
              </label>
            )}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">Retention Days *</span>
              <input
                type="number"
                required
                min="1"
                className="input-field"
                value={policyForm.retention_days}
                onChange={(e) => setPolicyForm({ ...policyForm, retention_days: parseInt(e.target.value) || 365 })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">Action After Retention *</span>
              <select
                required
                className="input-field"
                value={policyForm.action_after_retention}
                onChange={(e) => setPolicyForm({ ...policyForm, action_after_retention: e.target.value })}
              >
                {ACTION_OPTIONS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                checked={policyForm.is_active}
                onChange={(e) => setPolicyForm({ ...policyForm, is_active: e.target.checked })}
              />
              <span>Active</span>
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setPolicyModal(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {saving ? "Saving…" : editingPolicy ? "Update" : "Create"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
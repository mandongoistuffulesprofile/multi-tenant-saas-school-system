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

type RetentionPolicy = {
  policy_id: string;
  tenant_id: string;
  resource_type: string;
  retention_days: number;
  action_after_retention: string;
  is_active: boolean;
};

const ACTION_OPTIONS = [
  { value: "ARCHIVE", label: "ARCHIVE — Move to cold audit storage" },
  { value: "ANONYMIZE", label: "ANONYMIZE — Strip personal names, keep statistics" },
  { value: "DELETE", label: "DELETE — Permanently purge expired records" },
];

export default function RetentionPoliciesPage() {
  const [policies, setPolicies] = useState<RetentionPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [policyModal, setPolicyModal] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<RetentionPolicy | null>(null);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const [policyForm, setPolicyForm] = useState({
    resource_type: "",
    retention_days: 2555,
    action_after_retention: "ARCHIVE",
    is_active: true,
  });

  const resetForm = () => {
    setPolicyForm({
      resource_type: "",
      retention_days: 2555,
      action_after_retention: "ARCHIVE",
      is_active: true,
    });
    setEditingPolicy(null);
  };

  const loadPolicies = () => {
    api
      .get<RetentionPolicy[]>("/compliance/retention-policies")
      .then((res) => setPolicies(Array.isArray(res.data) ? res.data : []))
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
      if (editingPolicy) {
        await api.patch(`/compliance/retention-policies/${editingPolicy.policy_id}`, {
          retention_days: policyForm.retention_days,
          action_after_retention: policyForm.action_after_retention,
          is_active: policyForm.is_active,
        });
        toast(
          `Updated ${editingPolicy.resource_type} to ${policyForm.retention_days} days (${policyForm.action_after_retention}).`,
          {
            title: "Retention policy updated",
            type: "success",
          },
        );
      } else {
        await api.post("/compliance/retention-policies", {
          resource_type: policyForm.resource_type.trim().toUpperCase(),
          retention_days: policyForm.retention_days,
          action_after_retention: policyForm.action_after_retention,
          is_active: policyForm.is_active,
        });
        toast(
          `Created retention rule for ${policyForm.resource_type.trim().toUpperCase()} (${policyForm.retention_days} days).`,
          {
            title: "Retention policy created",
            type: "success",
          },
        );
      }
      setPolicyModal(false);
      resetForm();
      loadPolicies();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save retention policy.", { type: "error" });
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

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-display">Retention Policies</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Set how long school records are retained under Kenya ODPC &amp; MOE guidelines before archival or anonymization.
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
            syncUrl
            searchPlaceholder="Search retention policies…"
            emptyMessage="No retention policies configured yet."
            columns={[
              {
                key: "resource_type",
                header: "Record Category",
                render: (r) => <span className="font-mono text-xs text-slate-800 dark:text-slate-100 dark:text-slate-50">{r.resource_type}</span>,
              },
              {
                key: "retention_days",
                header: "Retention Window",
                render: (r) => (
                  <span className="tabular-nums">
                    {r.retention_days} days ({(r.retention_days / 365).toFixed(1)} yrs)
                  </span>
                ),
              },
              { key: "action_after_retention", header: "Action After Expiry" },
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
          title={editingPolicy ? `Edit Policy · ${editingPolicy.resource_type}` : "Add Retention Policy"}
          className="max-w-md"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            {!editingPolicy && (
              <FormField
                label="Record Category"
                required
                helper="Use a clear uppercase code (e.g. LEARNER_RECORDS, FEE_LEDGERS, GATE_LOGS)."
              >
                <Input
                  required
                  className="font-mono uppercase"
                  placeholder="e.g. FEE_LEDGERS"
                  value={policyForm.resource_type}
                  onChange={(e) => setPolicyForm({ ...policyForm, resource_type: e.target.value })}
                />
              </FormField>
            )}
            <FormField
              label="Retention Days"
              required
              helper="Tip: 365 days = 1 year · 2555 days = 7 years (standard Kenyan financial & student audit period)."
            >
              <Input
                type="number"
                required
                min="1"
                value={policyForm.retention_days}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, retention_days: parseInt(e.target.value, 10) || 365 })
                }
              />
            </FormField>
            <FormField label="Action After Retention Window" required>
              <select
                required
                className="input-field"
                value={policyForm.action_after_retention}
                onChange={(e) => setPolicyForm({ ...policyForm, action_after_retention: e.target.value })}
              >
                {ACTION_OPTIONS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </FormField>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                checked={policyForm.is_active}
                onChange={(e) => setPolicyForm({ ...policyForm, is_active: e.target.checked })}
              />
              <span>Policy Active</span>
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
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
                {editingPolicy ? "Update Policy" : "Create Policy"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
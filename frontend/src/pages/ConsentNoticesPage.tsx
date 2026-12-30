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

type ConsentNotice = {
  notice_id: string;
  notice_code: string;
  title: string;
  content_text: string;
  version: number;
  is_active: boolean;
  requires_renewal: boolean;
  renewal_period_days: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export default function ConsentNoticesPage() {
  const [notices, setNotices] = useState<ConsentNotice[]>([]);
  const [loading, setLoading] = useState(true);
  const [noticeModal, setNoticeModal] = useState(false);
  const [editingNotice, setEditingNotice] = useState<ConsentNotice | null>(null);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const [noticeForm, setNoticeForm] = useState({
    notice_code: "",
    title: "",
    content_text: "",
    version: 1,
    requires_renewal: false,
    renewal_period_days: "",
    is_active: true,
  });

  const resetForm = () => {
    setNoticeForm({
      notice_code: "",
      title: "",
      content_text: "",
      version: 1,
      requires_renewal: false,
      renewal_period_days: "",
      is_active: true,
    });
    setEditingNotice(null);
  };

  const loadNotices = () => {
    api
      .get<ConsentNotice[]>("/compliance/consent-notices")
      .then((res) => setNotices(res.data || []))
      .catch(() => setNotices([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadNotices();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/compliance/consent-notices", {
        notice_code: noticeForm.notice_code,
        title: noticeForm.title,
        content_text: noticeForm.content_text,
        version: noticeForm.version,
        requires_renewal: noticeForm.requires_renewal,
        renewal_period_days: noticeForm.renewal_period_days ? parseInt(noticeForm.renewal_period_days) : undefined,
      });
      toast("Consent notice created", { type: "success" });
      setNoticeModal(false);
      resetForm();
      loadNotices();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create notice", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNotice) return;
    setSaving(true);
    try {
      await api.patch(`/compliance/consent-notices/${editingNotice.notice_id}`, {
        title: noticeForm.title,
        content_text: noticeForm.content_text,
        is_active: noticeForm.is_active,
      });
      toast("Consent notice updated", { type: "success" });
      setNoticeModal(false);
      resetForm();
      loadNotices();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to update notice", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    resetForm();
    setNoticeModal(true);
  };

  const openEditModal = (notice: ConsentNotice) => {
    setNoticeForm({
      notice_code: notice.notice_code,
      title: notice.title,
      content_text: notice.content_text,
      version: notice.version,
      requires_renewal: notice.requires_renewal,
      renewal_period_days: notice.renewal_period_days?.toString() || "",
      is_active: notice.is_active,
    });
    setEditingNotice(notice);
    setNoticeModal(true);
  };

  const statusBadge = (isActive: boolean) =>
    isActive ? (
      <span className="inline-flex rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
        Active
      </span>
    ) : (
      <span className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
        Inactive
      </span>
    );

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-display">Consent Notices</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Manage guardian privacy policies, biometric consent forms, and annual renewal rules.
            </p>
          </div>
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Consent Notice
          </Button>
        </div>

        <ComplianceTabs />

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <DataTable
            data={notices}
            searchable
            syncUrl
            searchPlaceholder="Search consent notices…"
            emptyMessage="No consent notices configured"
            columns={[
              {
                key: "notice_code",
                header: "Code",
                render: (r) => <span className="font-mono text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{r.notice_code}</span>,
              },
              { key: "title", header: "Title" },
              { key: "version", header: "Version", render: (r) => `v${r.version}` },
              { key: "requires_renewal", header: "Renewal Required", render: (r) => (r.requires_renewal ? "Yes" : "No") },
              {
                key: "renewal_period_days",
                header: "Renewal Period (days)",
                render: (r) => r.renewal_period_days?.toString() || "—",
              },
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
          open={noticeModal}
          onClose={() => {
            setNoticeModal(false);
            resetForm();
          }}
          title={editingNotice ? "Edit Consent Notice" : "Add Consent Notice"}
          className="max-w-2xl"
        >
          <form onSubmit={editingNotice ? handleUpdate : handleCreate} className="space-y-4">
            {!editingNotice && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Notice Code *</span>
                <input
                  type="text"
                  required
                  className="input-field font-mono"
                  placeholder="e.g. PRIVACY_POLICY_V1"
                  value={noticeForm.notice_code}
                  onChange={(e) => setNoticeForm({ ...noticeForm, notice_code: e.target.value })}
                />
              </label>
            )}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Title *</span>
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g. Privacy Policy"
                value={noticeForm.title}
                onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Content Text *</span>
              <textarea
                required
                rows={6}
                className="input-field font-mono text-xs"
                placeholder="Full text of the consent notice..."
                value={noticeForm.content_text}
                onChange={(e) => setNoticeForm({ ...noticeForm, content_text: e.target.value })}
              />
            </label>
            {!editingNotice && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Version *</span>
                  <input
                    type="number"
                    required
                    min="1"
                    className="input-field"
                    value={noticeForm.version}
                    onChange={(e) => setNoticeForm({ ...noticeForm, version: parseInt(e.target.value) || 1 })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Renewal Period (days)</span>
                  <input
                    type="number"
                    min="1"
                    className="input-field"
                    placeholder="e.g. 365"
                    value={noticeForm.renewal_period_days}
                    onChange={(e) => setNoticeForm({ ...noticeForm, renewal_period_days: e.target.value })}
                  />
                </label>
                <label className="inline-flex items-center gap-2 pb-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                    checked={noticeForm.requires_renewal}
                    onChange={(e) => setNoticeForm({ ...noticeForm, requires_renewal: e.target.checked })}
                  />
                  <span>Requires Renewal</span>
                </label>
              </div>
            )}
            {editingNotice && (
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                  checked={noticeForm.is_active}
                  onChange={(e) => setNoticeForm({ ...noticeForm, is_active: e.target.checked })}
                />
                <span>Active</span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setNoticeModal(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {saving ? "Saving…" : editingNotice ? "Update" : "Create"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
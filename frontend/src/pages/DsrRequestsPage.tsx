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

type DSRRequest = {
  request_id: string;
  tenant_id: string;
  user_id: string;
  request_type: string;
  status: string;
  description: string | null;
  response_data: Record<string, any> | null;
  responded_by: string | null;
  responded_at: string | null;
  due_date: string | null;
  created_at: string;
  updated_at: string;
};

const STATUS_OPTIONS = ["PENDING", "IN_PROGRESS", "COMPLETED", "REJECTED"];
const TYPE_OPTIONS = ["ACCESS", "RECTIFICATION", "ERASURE", "RESTRICTION", "PORTABILITY", "OBJECTION", "OTHER"];

export default function DsrRequestsPage() {
  const [requests, setRequests] = useState<DSRRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [requestModal, setRequestModal] = useState(false);
  const [editingRequest, setEditingRequest] = useState<DSRRequest | null>(null);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const [requestForm, setRequestForm] = useState({
    user_id: "",
    request_type: "ACCESS",
    description: "",
    due_date: "",
    status: "PENDING",
    response_data: "",
  });

  const resetForm = () => {
    setRequestForm({
      user_id: "",
      request_type: "ACCESS",
      description: "",
      due_date: "",
      status: "PENDING",
      response_data: "",
    });
    setEditingRequest(null);
  };

  const loadRequests = () => {
    api
      .get<DSRRequest[]>("/compliance/dsr-requests")
      .then((res) => setRequests(res.data || []))
      .catch(() => setRequests([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadRequests();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/compliance/dsr-requests", {
        user_id: requestForm.user_id,
        request_type: requestForm.request_type,
        description: requestForm.description || undefined,
        due_date: requestForm.due_date || undefined,
      });
      toast("DSR request created", { type: "success" });
      setRequestModal(false);
      resetForm();
      loadRequests();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create request", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRequest) return;
    setSaving(true);
    try {
      let responseData: Record<string, any> = {};
      if (requestForm.response_data) {
        try {
          responseData = JSON.parse(requestForm.response_data);
        } catch {
          toast("Invalid JSON in response data", { type: "error" });
          setSaving(false);
          return;
        }
      }
      await api.patch(`/compliance/dsr-requests/${editingRequest.request_id}`, {
        status: requestForm.status,
        response_data: responseData,
      });
      toast("DSR request updated", { type: "success" });
      setRequestModal(false);
      resetForm();
      loadRequests();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to update request", { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateModal = () => {
    resetForm();
    setRequestModal(true);
  };

  const openEditModal = (request: DSRRequest) => {
    setRequestForm({
      user_id: request.user_id,
      request_type: request.request_type,
      description: request.description || "",
      due_date: request.due_date || "",
      status: request.status,
      response_data: request.response_data ? JSON.stringify(request.response_data, null, 2) : "",
    });
    setEditingRequest(request);
    setRequestModal(true);
  };

  const statusBadge = (status: string) => {
    const cls =
      status === "COMPLETED"
        ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300"
        : status === "IN_PROGRESS"
          ? "border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300"
          : status === "REJECTED"
            ? "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300"
            : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300";
    return <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>{status}</span>;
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
            <h1 className="text-display">Data Subject Requests</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Process access, rectification, and erasure requests within statutory deadlines.
            </p>
          </div>
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add DSR Request
          </Button>
        </div>

        <ComplianceTabs />

        {loading ? (
          <Skeleton rows={5} columns={5} />
        ) : (
          <DataTable
            data={requests}
            searchable
            syncUrl
            searchPlaceholder="Search data subject requests…"
            emptyMessage="No DSR requests recorded"
            columns={[
              {
                key: "request_id",
                header: "Request ID",
                render: (r) => <span className="font-mono text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{r.request_id.slice(0, 8)}…</span>,
              },
              {
                key: "user_id",
                header: "User ID",
                render: (r) => <span className="font-mono text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{r.user_id.slice(0, 8)}…</span>,
              },
              { key: "request_type", header: "Type" },
              { key: "status", header: "Status", render: (r) => statusBadge(r.status) },
              { key: "created_at", header: "Created", render: (r) => fmtDate(r.created_at) },
              { key: "due_date", header: "Due Date", render: (r) => fmtDate(r.due_date) },
              { key: "responded_at", header: "Responded", render: (r) => fmtDate(r.responded_at) },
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
          open={requestModal}
          onClose={() => {
            setRequestModal(false);
            resetForm();
          }}
          title={editingRequest ? "Edit DSR Request" : "Add DSR Request"}
          className="max-w-xl"
        >
          <form onSubmit={editingRequest ? handleUpdate : handleCreate} className="space-y-4">
            {!editingRequest && (
              <>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">User ID *</span>
                  <input
                    type="text"
                    required
                    className="input-field font-mono"
                    placeholder="User UUID"
                    value={requestForm.user_id}
                    onChange={(e) => setRequestForm({ ...requestForm, user_id: e.target.value })}
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Request Type *</span>
                    <select
                      required
                      className="input-field"
                      value={requestForm.request_type}
                      onChange={(e) => setRequestForm({ ...requestForm, request_type: e.target.value })}
                    >
                      {TYPE_OPTIONS.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Due Date (optional)</span>
                    <input
                      type="date"
                      className="input-field"
                      value={requestForm.due_date}
                      onChange={(e) => setRequestForm({ ...requestForm, due_date: e.target.value })}
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Description</span>
                  <textarea
                    rows={3}
                    className="input-field"
                    placeholder="Details of the request..."
                    value={requestForm.description}
                    onChange={(e) => setRequestForm({ ...requestForm, description: e.target.value })}
                  />
                </label>
              </>
            )}
            {editingRequest && (
              <>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Status *</span>
                  <select
                    required
                    className="input-field"
                    value={requestForm.status}
                    onChange={(e) => setRequestForm({ ...requestForm, status: e.target.value })}
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Response Data (JSON)</span>
                  <textarea
                    rows={6}
                    className="input-field font-mono text-xs"
                    placeholder='{"key": "value"}'
                    value={requestForm.response_data}
                    onChange={(e) => setRequestForm({ ...requestForm, response_data: e.target.value })}
                  />
                </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setRequestModal(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {saving ? "Saving…" : editingRequest ? "Update" : "Create"}
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
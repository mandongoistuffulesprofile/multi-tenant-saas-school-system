import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "../../lib/api";
import type { ExportTemplate, PlatformExport, Tenant } from "../../lib/types";
import { formatShortDateTime } from "../../lib/platform";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import Dialog from "../../components/dialog/Dialog";
import { FormField } from "../../components/molecules/FormField";
import DataTable from "../../components/organisms/DataTable";
import ViewState from "../../components/organisms/ViewState";
import { useToast } from "../../components/toast/ToastProvider";

function apiErrorMessage(err: unknown, fallback: string): string {
  return (
    (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
    fallback
  );
}

function exportStatusTone(status: string): "success" | "warning" | "danger" | "default" {
  switch (status.toUpperCase()) {
    case "COMPLETED":
      return "success";
    case "FAILED":
      return "danger";
    case "PENDING":
    case "RUNNING":
    case "PROCESSING":
      return "warning";
    default:
      return "default";
  }
}

function humanize(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export default function PlatformExportsPage() {
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [exports, setExports] = useState<PlatformExport[]>([]);
  const [templates, setTemplates] = useState<ExportTemplate[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ tenant_id: "", export_type: "" });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setState("loading");
    try {
      const [exportsRes, templatesRes, tenantsRes] = await Promise.all([
        api.get<PlatformExport[]>("/platform/exports"),
        api.get<ExportTemplate[]>("/platform/exports/templates"),
        api.get<Tenant[]>("/platform/tenants"),
      ]);
      setExports(Array.isArray(exportsRes.data) ? exportsRes.data : []);
      setTemplates(Array.isArray(templatesRes.data) ? templatesRes.data : []);
      const list = Array.isArray(tenantsRes.data) ? tenantsRes.data : [];
      setTenants(list);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const schoolName = (tenantId: string) =>
    tenants.find((tenant) => tenant.tenant_id === tenantId)?.school_name ||
    tenants.find((tenant) => tenant.tenant_id === tenantId)?.subdomain ||
    tenantId;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return exports;
    return exports.filter(
      (row) =>
        schoolName(row.tenant_id).toLowerCase().includes(q) ||
        row.export_type.toLowerCase().includes(q) ||
        row.status.toLowerCase().includes(q),
    );
  }, [exports, search, tenants]);

  const openCreate = () => {
    setFormError("");
    setForm({ tenant_id: tenants[0]?.tenant_id || "", export_type: templates[0]?.export_type || "" });
    setCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.tenant_id || !form.export_type) {
      setFormError("Choose a school and an export type.");
      return;
    }
    setFormError("");
    setSaving(true);
    try {
      await api.post("/platform/exports", {
        tenant_id: form.tenant_id,
        export_type: form.export_type,
        parameters: {},
      });
      toast(
        `${templates.find((tpl) => tpl.export_type === form.export_type)?.name || form.export_type} queued for ${schoolName(form.tenant_id)}.`,
        { title: "Export queued", type: "success" },
      );
      setCreateOpen(false);
      await load(false);
    } catch (err: unknown) {
      setFormError(apiErrorMessage(err, "Could not queue the export."));
    } finally {
      setSaving(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Failed to load platform exports."
        onRetry={() => void load(true)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">Data exports</h1>
          <p className="text-caption mt-1">
            Queue CSV exports for a school and track their status. Files are produced by the export worker.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void load(false)}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
          <Button onClick={openCreate} disabled={templates.length === 0 || tenants.length === 0}>
            New export
          </Button>
        </div>
      </div>

      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <div>
            <h2 className="text-heading">Export queue</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Newest requests appear first.</p>
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by school, type or status"
            aria-label="Filter exports"
            className="input-field w-full sm:w-64"
          />
        </div>
        <DataTable
          embedded
          pageSize={25}
          data={filtered}
          columns={[
            {
              key: "export_type",
              header: "Export",
              render: (row: PlatformExport) =>
                templates.find((tpl) => tpl.export_type === row.export_type)?.name ||
                humanize(row.export_type),
            },
            {
              key: "tenant_id",
              header: "School",
              render: (row: PlatformExport) => schoolName(row.tenant_id),
            },
            {
              key: "status",
              header: "Status",
              render: (row: PlatformExport) => (
                <Badge variant={exportStatusTone(row.status)}>{humanize(row.status)}</Badge>
              ),
            },
            {
              key: "record_count",
              header: "Rows",
              render: (row: PlatformExport) => (
                <span className="tabular-nums">{Number(row.record_count || 0).toLocaleString()}</span>
              ),
            },
            {
              key: "created_at",
              header: "Requested",
              render: (row: PlatformExport) => formatShortDateTime(row.created_at),
            },
            {
              key: "result",
              header: "File / error",
              sortable: false,
              render: (row: PlatformExport) =>
                row.error_message ? (
                  <span className="text-xs text-danger">{row.error_message}</span>
                ) : row.file_name ? (
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{row.file_name}</span>
                ) : (
                  <span className="text-xs text-slate-400 dark:text-slate-400">Waiting for worker</span>
                ),
            },
          ]}
          emptyKind={search.trim() ? "no-results" : "first-use"}
          emptyMessage={search.trim() ? "No exports match this filter." : "No exports queued yet."}
          emptyDescription={
            search.trim()
              ? "Clear the filter or try another school or export type."
              : "Use New export to queue a school report in CSV format."
          }
          keyField="export_id"
        />
      </Card>

      <Dialog
        open={createOpen}
        onClose={() => !saving && setCreateOpen(false)}
        title="Queue a new export"
        className="max-w-md"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          <FormField label="School" required>
            <select
              className="input-field"
              value={form.tenant_id}
              onChange={(e) => setForm({ ...form, tenant_id: e.target.value })}
              required
            >
              {tenants.map((tenant) => (
                <option key={tenant.tenant_id} value={tenant.tenant_id}>
                  {tenant.school_name} ({tenant.subdomain})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Export type" required helper="The worker writes a CSV file for this template.">
            <select
              className="input-field"
              value={form.export_type}
              onChange={(e) => setForm({ ...form, export_type: e.target.value })}
              required
            >
              {templates.map((tpl) => (
                <option key={tpl.export_type} value={tpl.export_type}>
                  {tpl.name} ({tpl.format})
                </option>
              ))}
            </select>
          </FormField>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            This export can contain personal data. Share the file only through an agreed handover channel.
          </p>
          <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-3">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Queue export
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

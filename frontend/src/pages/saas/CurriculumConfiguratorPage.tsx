import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { useToast } from "../../components/toast/ToastProvider";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import Dialog from "../../components/dialog/Dialog";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import { FormField } from "../../components/molecules/FormField";
import ViewState from "../../components/organisms/ViewState";
import DataTable from "../../components/organisms/DataTable";
import { formatShortDate } from "../../lib/platform";
import type { CurriculumVersion, LearningArea, Strand } from "../../lib/types";

function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } } };
  return e?.response?.data?.message || fallback;
}

export default function SaaSCurriculumPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [versions, setVersions] = useState<CurriculumVersion[]>([]);
  const [areas, setAreas] = useState<LearningArea[]>([]);
  const [strands, setStrands] = useState<Strand[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ version_label: "", description: "", effective_from: "2026-01-01" });
  const [saving, setSaving] = useState(false);

  const [inspectVersion, setInspectVersion] = useState<CurriculumVersion | null>(null);
  const [toggleTarget, setToggleTarget] = useState<CurriculumVersion | null>(null);
  const [toggling, setToggling] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const [verRes, areaRes, strandRes] = await Promise.all([
        api.get<CurriculumVersion[]>("/curriculum/versions"),
        api.get<LearningArea[]>("/curriculum/areas"),
        api.get<Strand[]>("/curriculum/strands"),
      ]);
      setVersions(Array.isArray(verRes.data) ? verRes.data : []);
      setAreas(Array.isArray(areaRes.data) ? areaRes.data : []);
      setStrands(Array.isArray(strandRes.data) ? strandRes.data : []);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post("/platform/curriculum/versions", { ...form, is_published: false });
      toast(`Created draft curriculum "${form.version_label}". Inspect and publish when ready for schools.`, {
        title: "Curriculum version added",
        type: "success",
      });
      setCreateOpen(false);
      setForm({ version_label: "", description: "", effective_from: "2026-01-01" });
      await load();
    } catch (err: unknown) {
      toast(apiErrorMessage(err, "Could not create curriculum version."), { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    const nextPublished = !toggleTarget.is_published;
    try {
      // Publishing goes through the publish endpoint, which refuses a version
      // with unmapped learning areas. The PATCH only accepts unpublishing.
      if (nextPublished) {
        await api.post(`/platform/curriculum/versions/${toggleTarget.version_id}/publish`);
      } else {
        await api.patch(`/platform/curriculum/versions/${toggleTarget.version_id}`, {
          is_published: false,
        });
      }
      toast(
        nextPublished
          ? `${toggleTarget.version_label} is now published for all schools to select.`
          : `${toggleTarget.version_label} moved back to draft.`,
        { title: nextPublished ? "Curriculum published" : "Moved to draft", type: "success" },
      );
      setToggleTarget(null);
      await load();
    } catch (err: unknown) {
      toast(apiErrorMessage(err, "Failed to update curriculum publication status."), { type: "error" });
    } finally {
      setToggling(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Failed to load KICD CBC curriculum versions."
        onRetry={() => void load()}
      />
    );
  }

  const versionAreas = inspectVersion
    ? areas.filter((a) => !a.version_id || a.version_id === inspectVersion.version_id)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">{t("saas.curriculum")}</h1>
          <p className="text-caption mt-1">
            Manage platform-wide KICD CBC curriculum revisions available to schools.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          New CBC version
        </Button>
      </div>

      <Card padded={false}>
        <div className="px-5 py-3.5">
          <h2 className="text-heading">Curriculum versions</h2>
        </div>
        <DataTable
          embedded
          pageSize={25}
          data={versions}
          columns={[
            { key: "version_label", header: t("version") },
            { key: "description", header: t("description") },
            {
              key: "effective_from",
              header: t("saas.effective_from"),
              render: (row: CurriculumVersion) => formatShortDate(row.effective_from),
            },
            {
              key: "is_published",
              header: t("status"),
              render: (row: CurriculumVersion) => (
                <Badge variant={row.is_published ? "success" : "warning"}>
                  {row.is_published ? t("published") : t("draft")}
                </Badge>
              ),
            },
            {
              key: "actions",
              header: t("actions"),
              sortable: false,
              render: (row: CurriculumVersion) => (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setInspectVersion(row)}>
                    Inspect Areas
                  </Button>
                  <Button
                    size="sm"
                    variant={row.is_published ? "secondary" : "primary"}
                    onClick={() => setToggleTarget(row)}
                  >
                    {row.is_published ? "Unpublish" : "Publish"}
                  </Button>
                </div>
              ),
            },
          ]}
          emptyMessage="No curriculum versions registered yet."
          keyField="version_id"
        />
      </Card>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="Create CBC Curriculum Version" className="max-w-md">
        <form onSubmit={handleCreate} className="space-y-4">
          <FormField label="Version Title" required helper="Shown to school admins when pinning curriculum.">
            <input
              required
              className="input-field"
              placeholder="e.g. KICD Rationalised 2026 Rev B"
              value={form.version_label}
              onChange={(e) => setForm({ ...form, version_label: e.target.value })}
            />
          </FormField>
          <FormField label="Effective Date" required>
            <input
              type="date"
              required
              className="input-field"
              value={form.effective_from}
              onChange={(e) => setForm({ ...form, effective_from: e.target.value })}
            />
          </FormField>
          <FormField label="Notes / Summary">
            <textarea
              rows={2}
              className="input-field"
              placeholder="Key updates in strands or learning areas"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </FormField>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create Draft
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(inspectVersion)}
        onClose={() => setInspectVersion(null)}
        title={inspectVersion?.version_label || "Learning Areas"}
        className="max-w-lg"
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{inspectVersion?.description || "KICD learning areas & strands."}</p>
          {versionAreas.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 py-4 text-center">No learning areas mapped yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600">
              {versionAreas.map((area) => {
                const areaStrands = strands.filter((s) => s.area_id === area.area_id);
                return (
                  <div key={area.area_id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                        {area.name} <span className="font-mono text-xs text-slate-500 dark:text-slate-400">({area.code})</span>
                      </span>
                      <Badge variant="default">
                        {String(area.grade_band || "")
                          .replace(/_/g, " ")
                          .toLowerCase()
                          .replace(/^\w/, (c) => c.toUpperCase()) || "All bands"}
                      </Badge>
                    </div>
                    {areaStrands.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Strands: {areaStrands.map((s) => s.name).join(", ")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        onClose={() => setToggleTarget(null)}
        onConfirm={handleTogglePublish}
        loading={toggling}
        variant={toggleTarget?.is_published ? "warning" : "primary"}
        title={
          toggleTarget?.is_published
            ? `Unpublish ${toggleTarget.version_label}?`
            : `Publish ${toggleTarget?.version_label}?`
        }
        description={
          toggleTarget?.is_published
            ? "New schools will no longer see this version during onboarding."
            : "All schools on the platform will be able to select and pin this KICD curriculum version."
        }
        confirmLabel={toggleTarget?.is_published ? "Unpublish Version" : "Publish Version"}
      />
    </div>
  );
}

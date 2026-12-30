import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { FeeCategory, FeeCategoryRequest } from "../lib/types";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import Button from "../components/atoms/Button";
import Input from "../components/atoms/Input";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import ViewState from "../components/organisms/ViewState";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";

const emptyForm: FeeCategoryRequest = {
  code: "",
  name: "",
  description: "",
  is_tuition: false,
  is_optional: true,
  requires_consent: false,
  is_active: true,
};

export default function FinanceFeeCategoriesPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [categories, setCategories] = useState<FeeCategory[]>([]);
  const [templates, setTemplates] = useState<FeeCategoryRequest[]>([]);
  const [state, setState] = useState<"loading" | "content" | "error" | "forbidden">("loading");
  const [editing, setEditing] = useState<FeeCategory | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<FeeCategoryRequest>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deactivateTarget, setDeactivateTarget] = useState<FeeCategory | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  const load = useCallback(async () => {
    try {
      const [{ data: categoriesData }, { data: templatesData }] = await Promise.all([
        api.get<FeeCategory[]>("/finance/fee-categories"),
        api.get<FeeCategoryRequest[]>("/finance/fee-categories/templates"),
      ]);
      setCategories(Array.isArray(categoriesData) ? categoriesData : []);
      setTemplates(Array.isArray(templatesData) ? templatesData : []);
      setState("content");
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      setState(status === 401 || status === 403 ? "forbidden" : "error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setFieldErrors({});
    setOpen(true);
  };

  const openCreateFromTemplate = (template: FeeCategoryRequest) => {
    setEditing(null);
    setForm({
      ...emptyForm,
      code: template.code,
      name: template.name,
      description: template.description,
      is_tuition: template.is_tuition,
      is_optional: template.is_optional,
      requires_consent: template.requires_consent,
    });
    setFieldErrors({});
    setOpen(true);
  };

  const openEdit = (category: FeeCategory) => {
    setEditing(category);
    setForm({
      code: category.code,
      name: category.name,
      description: category.description ?? "",
      is_tuition: category.is_tuition,
      is_optional: category.is_optional,
      requires_consent: category.requires_consent,
      is_active: category.is_active ?? true,
    });
    setFieldErrors({});
    setOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFieldErrors({});

    const request: FeeCategoryRequest = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description?.trim() ?? "",
      is_tuition: !!form.is_tuition,
      is_optional: !!form.is_optional,
      requires_consent: !!form.requires_consent,
    };

    try {
      if (editing) {
        await api.patch(`/finance/fee-categories/${editing.category_id}`, request);
        toast(`Updated fee category "${request.name}".`, {
          title: "Fee category updated",
          type: "success",
        });
      } else {
        await api.post("/finance/fee-categories", request);
        toast(`Added "${request.name}". You can now set termly KES amounts under Fee Structures.`, {
          title: "Fee category created",
          type: "success",
        });
      }
      setOpen(false);
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      if (Array.isArray(data?.field_errors)) {
        const map: Record<string, string> = {};
        for (const fe of data.field_errors) map[fe.field] = fe.message;
        setFieldErrors(map);
      } else {
        toast(data?.message || t("errors.network_error"), {
          type: "error",
          title: t("error"),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await api.delete(`/finance/fee-categories/${deactivateTarget.category_id}`);
      toast(`"${deactivateTarget.name}" will no longer be selectable on new fee structures.`, {
        title: "Category deactivated",
        type: "success",
      });
      setDeactivateTarget(null);
      await load();
    } catch (err: any) {
      toast(err?.response?.data?.message || t("errors.network_error"), {
        type: "error",
        title: t("error"),
      });
    } finally {
      setDeactivating(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "forbidden") return <ViewState state="forbidden" onDismiss={() => history.back()} />;
  if (state === "error") {
    return <ViewState state="error" onRetry={() => { setState("loading"); void load(); }} />;
  }

  const globalCategories = categories.filter((c) => !c.is_custom);
  const customCategories = categories.filter((c) => c.is_custom);

  return (
    <ErrorBoundary>
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-display">{t("fee_categories")}</h1>
            <p className="text-body">{t("fee_categories_description")}</p>
          </div>
          <Button variant="primary" onClick={openCreate}>
            {t("add_fee_category")}
          </Button>
        </div>

        {templates.length > 0 && (
          <Card title={t("quick_add_templates", { defaultValue: "Quick Add Kenyan School Levies" })}>
            <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
              {t("quick_add_templates_desc", {
                defaultValue: "Add common Kenyan school fee types with one click, pre-filled with recommended settings.",
              })}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {templates.map((template) => {
                const exists = categories.some((c) => c.code === template.code && c.tenant_id);
                return (
                  <Button
                    key={template.code}
                    variant={exists ? "secondary" : "ghost"}
                    size="sm"
                    className="h-auto py-3 text-left gap-2 border border-slate-200 dark:border-slate-700 dark:border-slate-600"
                    onClick={() => !exists && openCreateFromTemplate(template)}
                    disabled={exists}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{template.name}</div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{template.code}</div>
                    </div>
                    {exists && (
                      <Badge variant="default" className="text-xs">
                        {t("added", { defaultValue: "Added" })}
                      </Badge>
                    )}
                  </Button>
                );
              })}
            </div>
          </Card>
        )}

        <Card title={t("custom_fee_categories")}>
          {customCategories.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t("no_custom_fee_categories")}</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {customCategories.map((category) => (
                <li
                  key={category.category_id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3"
                >
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                      {category.name}{" "}
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">({category.code})</span>
                    </div>
                    {category.description && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">{category.description}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {category.is_tuition && <Badge variant="info">{t("is_tuition")}</Badge>}
                      {category.is_optional && <Badge variant="default">{t("is_optional")}</Badge>}
                      {category.requires_consent && (
                        <Badge variant="warning">{t("requires_consent")}</Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => openEdit(category)}>
                      {t("edit")}
                    </Button>
                    <Button variant="danger-outline" size="sm" onClick={() => setDeactivateTarget(category)}>
                      {t("deactivate")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t("standard_fee_categories")}>
          <ul className="divide-y divide-slate-200">
            {globalCategories.map((category) => (
              <li
                key={category.category_id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3"
              >
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                    {category.name}{" "}
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">({category.code})</span>
                  </div>
                  {category.description && (
                    <p className="text-sm text-slate-500 dark:text-slate-400">{category.description}</p>
                  )}
                </div>
                <Badge variant="default">{t("standard")}</Badge>
              </li>
            ))}
          </ul>
        </Card>

        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          title={editing ? t("edit_fee_category") : t("add_fee_category")}
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label={t("code")}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              error={fieldErrors.code}
              placeholder="e.g. SWIMMING"
              required
            />
            <Input
              label={t("name")}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={fieldErrors.name}
              placeholder={t("swimming_lessons")}
              required
            />
            <Input
              label={t("description")}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              error={fieldErrors.description}
              placeholder="Short note shown to bursars"
            />

            <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/70 p-3">
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!form.is_tuition}
                  onChange={(e) => setForm({ ...form, is_tuition: e.target.checked })}
                />
                {t("is_tuition")}
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!form.is_optional}
                  onChange={(e) => setForm({ ...form, is_optional: e.target.checked })}
                />
                {t("is_optional")}
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!form.requires_consent}
                  onChange={(e) => setForm({ ...form, requires_consent: e.target.checked })}
                />
                {t("requires_consent")}
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                {t("cancel")}
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {t("save")}
              </Button>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={deactivateTarget !== null}
          onClose={() => setDeactivateTarget(null)}
          onConfirm={handleConfirmDelete}
          loading={deactivating}
          variant="warning"
          title={
            deactivateTarget ? `Deactivate "${deactivateTarget.name}"?` : "Deactivate fee category?"
          }
          description="You are hiding this custom fee category from new fee structures."
          consequence="Existing invoices and payment receipts keep this fee line intact; only future structures stop offering it."
          confirmLabel="Deactivate Category"
        />
      </div>
    </ErrorBoundary>
  );
}

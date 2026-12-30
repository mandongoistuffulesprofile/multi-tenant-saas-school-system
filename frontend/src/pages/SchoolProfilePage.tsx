import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Building2, RotateCcw, ShieldCheck, Sliders } from "lucide-react";
import { api } from "../lib/api";
import { schoolHost } from "../lib/platformDomain";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import { FormField } from "../components/molecules/FormField";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import { KENYA_COUNTY_NAMES, subCountiesFor } from "../data/kenyaLocations";
import {
  CAPABILITY_CATALOG,
  CONFIGURABLE_ROLES,
  ConfigurableRole,
  DEFAULT_CUSTOMIZATIONS,
  DEFAULT_ROLE_PERMISSIONS,
  RoleCapabilityKey,
  SchoolCustomizations,
  useCustomizationsStore,
} from "../lib/customizations";
import { useAuthStore } from "../lib/authStore";

type SettingsTab = "identity" | "workflows" | "roles";

const CAPABILITY_CATEGORIES: Array<"Academics & Class" | "Finance & Bursary" | "Administration & Security"> = [
  "Academics & Class",
  "Finance & Bursary",
  "Administration & Security",
];

export default function SchoolProfilePage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const tenantId = useAuthStore((s) => s.tenantId);
  const { data: storedCustomizations, load: loadCustomizations, save: saveCustomizations } =
    useCustomizationsStore();

  const [tab, setTab] = useState<SettingsTab>("identity");
  const [school, setSchool] = useState<any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [savingIdentity, setSavingIdentity] = useState(false);
  const [loading, setLoading] = useState(true);

  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [faviconPreview, setFaviconPreview] = useState<string | null>(null);
  const [stampPreview, setStampPreview] = useState<string | null>(null);
  const [headSigPreview, setHeadSigPreview] = useState<string | null>(null);

  // Local draft of customizations for zero-jank editing before Save
  const [customDraft, setCustomDraft] = useState<SchoolCustomizations>(DEFAULT_CUSTOMIZATIONS);
  const [selectedRole, setSelectedRole] = useState<ConfigurableRole>("TEACHER");
  const [savingCustom, setSavingCustom] = useState(false);
  const [resetRoleTarget, setResetRoleTarget] = useState<ConfigurableRole | null>(null);

  const applySchool = (data: any) => {
    setSchool(data);
    setForm({
      school_name: data?.school_name ?? "",
      moe_registration_number: data?.moe_registration_number ?? "",
      knec_code: data?.knec_code ?? "",
      nemis_code: data?.nemis_code ?? "",
      kemis_code: data?.kemis_code ?? "",
      county: data?.county ?? "",
      sub_county: data?.sub_county ?? "",
      zone_ward: data?.zone_ward ?? "",
      address: data?.address ?? "",
      default_locale: data?.default_locale ?? "en-KE",
      hosts_junior: data?.hosts_junior ? "true" : "false",
      kra_pin: data?.kra_pin ?? "",
      mpesa_account_format: data?.mpesa_account_format ?? "STUDENT_ADM_NO",
      school_motto: data?.school_motto ?? "",
      primary_color: data?.primary_color ?? "#16283A",
    });
    setLogoPreview(data?.logo_ref ?? null);
    setFaviconPreview(data?.favicon_ref ?? null);
    setStampPreview(data?.stamp_ref ?? null);
    setHeadSigPreview(data?.head_signature_ref ?? null);
  };

  useEffect(() => {
    let alive = true;
    Promise.all([api.get("/school"), loadCustomizations(tenantId, true)])
      .then(([schoolRes, customRes]) => {
        if (!alive) return;
        applySchool(schoolRes.data);
        setCustomDraft(customRes);
      })
      .catch(() => {
        if (alive) toast(t("school_profile_page.load_failed"), { type: "error" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  useEffect(() => {
    setCustomDraft(storedCustomizations);
  }, [storedCustomizations]);

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingIdentity(true);
    try {
      const payload = {
        ...form,
        hosts_junior: form.hosts_junior === "true",
        logo_ref: logoPreview,
        favicon_ref: faviconPreview,
        stamp_ref: stampPreview,
        head_signature_ref: headSigPreview,
      };
      const res = await api.patch("/school", payload);
      applySchool(res.data);
      toast(t("school_profile_page.saved_identity_body"), {
        title: t("school_profile_page.saved_identity_title"),
        type: "success",
      });
    } catch (err: any) {
      const detail = err?.response?.data?.errors?.[0]?.message || err?.response?.data?.error?.details?.[0]?.message;
      toast(detail || err?.response?.data?.message || t("school_profile_page.save_failed"), { type: "error" });
    } finally {
      setSavingIdentity(false);
    }
  };

  const handleSaveCustomizations = async (successTitle: string, successBody: string) => {
    setSavingCustom(true);
    try {
      const saved = await saveCustomizations(customDraft);
      setCustomDraft(saved);
      toast(successBody, { title: successTitle, type: "success" });
    } catch (err: any) {
      toast(err?.response?.data?.message || t("school_profile_page.save_custom_failed"), {
        title: t("school_profile_page.save_failed_title"),
        type: "error",
      });
    } finally {
      setSavingCustom(false);
    }
  };

  const toggleCapability = (role: ConfigurableRole, key: RoleCapabilityKey) => {
    setCustomDraft((prev) => ({
      ...prev,
      role_permissions: {
        ...prev.role_permissions,
        [role]: {
          ...prev.role_permissions[role],
          [key]: !prev.role_permissions[role][key],
        },
      },
    }));
  };

  const confirmResetRole = async () => {
    if (!resetRoleTarget) return;
    const roleLabel = CONFIGURABLE_ROLES.find((r) => r.code === resetRoleTarget)?.label || resetRoleTarget;
    const nextDraft: SchoolCustomizations = {
      ...customDraft,
      role_permissions: {
        ...customDraft.role_permissions,
        [resetRoleTarget]: { ...DEFAULT_ROLE_PERMISSIONS[resetRoleTarget] },
      },
    };
    setCustomDraft(nextDraft);
    setResetRoleTarget(null);
    setSavingCustom(true);
    try {
      const saved = await saveCustomizations(nextDraft);
      setCustomDraft(saved);
      toast(t("school_profile_page.role_reset_body", { role: roleLabel }), {
        title: t("school_profile_page.role_reset_title", { role: roleLabel }),
        type: "info",
      });
    } catch {
      toast(t("school_profile_page.role_reset_failed"), { type: "error" });
    } finally {
      setSavingCustom(false);
    }
  };

  const readImageFile = (file: File | undefined, onDone: (dataUrl: string) => void) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast("Choose an image file (PNG, JPG or WebP).", { type: "error" });
      return;
    }
    if (file.size > 512 * 1024) {
      toast("This image is too large. Choose a file under 512 KB.", { type: "error" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onDone(reader.result as string);
    reader.readAsDataURL(file);
  };

  const subCountyOptions = subCountiesFor(form.county);

  if (loading) {
    return (
      <ErrorBoundary>
        <div className="max-w-5xl mx-auto">
          <div className="card p-6 animate-pulse space-y-4">
            <div className="h-6 bg-slate-200 dark:bg-slate-700 rounded w-1/3" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-1/4" />
                  <div className="h-9 bg-slate-100 dark:bg-slate-800 rounded w-full" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </ErrorBoundary>
    );
  }

  if (!school) {
    return (
      <ErrorBoundary>
        <div className="max-w-5xl mx-auto">
          <div className="card p-8 text-center">
            <p className="text-body">{t("school_profile_page.not_found")}</p>
          </div>
        </div>
      </ErrorBoundary>
    );
  }

  const activeRoleMeta = CONFIGURABLE_ROLES.find((r) => r.code === selectedRole)!;
  const activeRolePerms = customDraft.role_permissions[selectedRole];
  const enabledCount = Object.values(activeRolePerms).filter(Boolean).length;

  return (
    <ErrorBoundary>
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Clean Page Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-heading text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.heading")}</h1>
            <p className="text-caption mt-1 max-w-2xl">{t("school_profile_page.heading_subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={school.status === "ACTIVE" ? "success" : "warning"}>{school.status ?? "ACTIVE"}</Badge>
            <span className="text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 rounded-md px-2.5 py-1">
              {schoolHost(school.subdomain)}
            </span>
            <button
              type="button"
              className="text-xs font-medium text-brand-800 hover:underline"
              onClick={() => {
                navigator.clipboard?.writeText(schoolHost(school.subdomain)).catch(() => {});
              }}
              aria-label="Copy school code"
            >
              Copy
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 flex flex-wrap gap-1" role="tablist" aria-label={t("school_profile_page.tablist_aria")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "identity"}
            onClick={() => setTab("identity")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === "identity"
                ? "border-brand-800 text-brand-800 bg-white dark:bg-slate-800 rounded-t-lg"
                : "border-transparent text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50"
            }`}
          >
            <Building2 className="w-4 h-4" aria-hidden="true" />
            {t("school_profile_page.tab_identity")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "workflows"}
            onClick={() => setTab("workflows")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === "workflows"
                ? "border-brand-800 text-brand-800 bg-white dark:bg-slate-800 rounded-t-lg"
                : "border-transparent text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50"
            }`}
          >
            <Sliders className="w-4 h-4" aria-hidden="true" />
            {t("school_profile_page.tab_workflows")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "roles"}
            onClick={() => setTab("roles")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === "roles"
                ? "border-brand-800 text-brand-800 bg-white dark:bg-slate-800 rounded-t-lg"
                : "border-transparent text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50"
            }`}
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {t("school_profile_page.tab_roles")}
          </button>
        </div>

        {/* TAB 1: Identity & Official Documents */}
        {tab === "identity" && (
          <form onSubmit={handleSaveIdentity} className="card p-6 space-y-6">
            <div>
              <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.ministry_heading")}</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">{t("school_profile_page.ministry_desc")}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField label={t("school_profile_page.school_name")} required helper={t("school_profile_page.name_helper")}>
                <input
                  required
                  className="input-field"
                  value={form.school_name ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, school_name: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.motto")} helper={t("school_profile_page.motto_helper")}>
                <input
                  className="input-field italic"
                  placeholder={t("school_profile_page.motto_placeholder")}
                  value={form.school_motto ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, school_motto: e.target.value }))}
                />
              </FormField>

              <FormField
                label={t("school_profile_page.moe_registration_number")}
                helper={t("school_profile_page.moe_helper")}
              >
                <input
                  className="input-field font-mono"
                  placeholder={t("school_profile_page.moe_placeholder")}
                  value={form.moe_registration_number ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, moe_registration_number: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.knec_code")} helper={t("school_profile_page.knec_helper")}>
                <input
                  className="input-field font-mono"
                  placeholder="e.g. 20401001"
                  value={form.knec_code ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, knec_code: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.nemis_code")} helper={t("school_profile_page.nemis_helper")}>
                <input
                  className="input-field font-mono"
                  placeholder="e.g. 01012001"
                  value={form.nemis_code ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, nemis_code: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.kemis_code")} helper={t("school_profile_page.kemis_helper")}>
                <input
                  className="input-field font-mono"
                  placeholder="e.g. KEMIS-20401"
                  value={form.kemis_code ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, kemis_code: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.county")}>
                <select
                  className="input-field"
                  value={form.county ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, county: e.target.value, sub_county: "" }))}
                >
                  <option value="">{t("school_profile_page.select_county")}</option>
                  {KENYA_COUNTY_NAMES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField label={t("school_profile_page.sub_county")} helper={t("school_profile_page.sub_county_helper")}>
                {subCountyOptions.length > 0 ? (
                  <select
                    className="input-field"
                    value={form.sub_county ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, sub_county: e.target.value }))}
                  >
                    <option value="">{t("school_profile_page.select_sub_county")}</option>
                    {subCountyOptions.map((sc) => (
                      <option key={sc} value={sc}>
                        {sc}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input-field"
                    placeholder={t("school_profile_page.sub_county_placeholder")}
                    value={form.sub_county ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, sub_county: e.target.value }))}
                  />
                )}
              </FormField>

              <FormField label={t("school_profile_page.zone_ward")}>
                <input
                  className="input-field"
                  placeholder={t("school_profile_page.zone_placeholder")}
                  value={form.zone_ward ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, zone_ward: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.address")}>
                <input
                  className="input-field"
                  placeholder={t("school_profile_page.address_placeholder")}
                  value={form.address ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.kra_pin")} helper={t("school_profile_page.kra_helper")}>
                <input
                  className="input-field font-mono"
                  placeholder="e.g. P051234567Z"
                  value={form.kra_pin ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, kra_pin: e.target.value }))}
                />
              </FormField>

              <FormField
                label={t("school_profile_page.mpesa_account_format")}
                helper={t("school_profile_page.mpesa_format_helper")}
              >
                <select
                  className="input-field"
                  value={form.mpesa_account_format ?? "STUDENT_ADM_NO"}
                  onChange={(e) => setForm((f) => ({ ...f, mpesa_account_format: e.target.value }))}
                >
                  <option value="STUDENT_ADM_NO">{t("school_profile_page.mpesa_opt_adm")}</option>
                  <option value="NEMIS_UPI">{t("school_profile_page.mpesa_opt_upi")}</option>
                  <option value="INVOICE_NO">{t("school_profile_page.mpesa_opt_invoice")}</option>
                </select>
              </FormField>

              <FormField label={t("school_profile_page.hosts_junior")} helper={t("school_profile_page.hosts_junior_helper")}>
                <select
                  className="input-field"
                  value={form.hosts_junior ?? "false"}
                  onChange={(e) => setForm((f) => ({ ...f, hosts_junior: e.target.value }))}
                >
                  <option value="true">{t("school_profile_page.junior_yes")}</option>
                  <option value="false">{t("school_profile_page.junior_no")}</option>
                </select>
              </FormField>

              <FormField label={t("school_profile_page.default_locale")} helper={t("school_profile_page.locale_helper")}>
                <select
                  className="input-field"
                  value={form.default_locale ?? "en"}
                  onChange={(e) => setForm((f) => ({ ...f, default_locale: e.target.value }))}
                >
                  <option value="en">English (Kenya)</option>
                  <option value="sw">Kiswahili</option>
                </select>
              </FormField>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600">
              <FormField
                label="Brand colour"
                helper="One primary colour for your school pages and app icon theme. Choose a dark colour with at least 4.5:1 contrast with white; pale colours are rejected."
              >
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    aria-label="Brand colour picker"
                    value={/^#[0-9a-fA-F]{6}$/.test(form.primary_color || "") ? form.primary_color : "#16283A"}
                    onChange={(e) => setForm((f) => ({ ...f, primary_color: e.target.value.toUpperCase() }))}
                    className="h-10 w-14 cursor-pointer rounded border border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-1"
                  />
                  <input
                    type="text"
                    className="input-field max-w-[10rem] font-mono"
                    value={form.primary_color ?? "#16283A"}
                    onChange={(e) => setForm((f) => ({ ...f, primary_color: e.target.value }))}
                    placeholder="#16283A"
                    maxLength={7}
                  />
                  <span
                    aria-hidden="true"
                    className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-semibold text-white"
                    style={{
                      backgroundColor: /^#[0-9a-fA-F]{6}$/.test(form.primary_color || "")
                        ? form.primary_color
                        : "#16283A",
                    }}
                  >
                    Preview
                  </span>
                </div>
                {/^#[0-9a-fA-F]{6}$/.test(form.primary_color || "") &&
                  (() => {
                    const hex = (form.primary_color || "").replace("#", "");
                    const channel = (off: number) => {
                      const v = parseInt(hex.slice(off, off + 2), 16) / 255;
                      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
                    };
                    const lum = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
                    const contrast = 1.05 / (lum + 0.05);
                    return contrast < 4.5 ? (
                      <p className="mt-2 text-xs text-red-600 dark:text-red-300">
                        This colour is too light: it has {contrast.toFixed(1)}:1 contrast with white, below the 4.5:1 minimum. Choose a darker colour.
                      </p>
                    ) : null;
                  })()}
              </FormField>
            </div>

            {/* Official Stamps & Signatures */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <label className="label">{t("school_profile_page.logo")}</label>
                <div className="flex items-center gap-3">
                  {logoPreview ? (
                    <img src={logoPreview} alt={t("school_profile_page.logo_alt")} className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 dark:border-slate-600" />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 flex items-center justify-center text-xs text-slate-400 dark:text-slate-400">
                      {t("school_profile_page.no_logo")}
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 dark:border-slate-700 dark:border-slate-600 file:bg-white dark:bg-slate-800 file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setLogoPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.logo_helper")}</p>
              </div>

              <div className="space-y-2">
                <label className="label">Favicon</label>
                <div className="flex items-center gap-3">
                  {faviconPreview ? (
                    <img src={faviconPreview} alt="Favicon" className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 dark:border-slate-600" />
                  ) : (
                    <div className="w-8 h-8 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 flex items-center justify-center text-xs text-slate-400 dark:text-slate-400">
                      —
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 dark:border-slate-700 dark:border-slate-600 file:bg-white dark:bg-slate-800 file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setFaviconPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Small icon shown in browser tabs.</p>
              </div>

              <div className="space-y-2">
                <label className="label">{t("school_profile_page.head_signature")}</label>
                <div className="flex items-center gap-3">
                  {headSigPreview ? (
                    <img src={headSigPreview} alt={t("school_profile_page.signature_alt")} className="w-24 h-14 rounded-lg object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-1" />
                  ) : (
                    <div className="w-24 h-14 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 flex items-center justify-center text-xs text-slate-400 dark:text-slate-400">
                      {t("school_profile_page.no_signature")}
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 dark:border-slate-700 dark:border-slate-600 file:bg-white dark:bg-slate-800 file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setHeadSigPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.signature_helper")}</p>
              </div>

              <div className="space-y-2">
                <label className="label">{t("school_profile_page.stamp_label")}</label>
                <div className="flex items-center gap-3">
                  {stampPreview ? (
                    <img src={stampPreview} alt={t("school_profile_page.stamp_alt")} className="w-16 h-16 rounded-lg object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-1" />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 flex items-center justify-center text-xs text-slate-400 dark:text-slate-400">
                      {t("school_profile_page.no_stamp")}
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 dark:border-slate-700 dark:border-slate-600 file:bg-white dark:bg-slate-800 file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setStampPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.stamp_helper")}</p>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button variant="primary" type="submit" loading={savingIdentity}>
                {t("school_profile_page.save")}
              </Button>
            </div>
          </form>
        )}

        {/* TAB 2: Daily Workflow Defaults */}
        {tab === "workflows" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveCustomizations(
                t("school_profile_page.save_defaults_title"),
                t("school_profile_page.save_defaults_body"),
              );
            }}
            className="space-y-6"
          >
            <div className="card p-6 space-y-5">
              <div>
                <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.attendance_heading")}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">{t("school_profile_page.attendance_desc")}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  label={t("school_profile_page.session_label")}
                  helper={t("school_profile_page.session_helper")}
                >
                  <select
                    className="input-field"
                    value={customDraft.school_preferences.default_attendance_session}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        school_preferences: {
                          ...prev.school_preferences,
                          default_attendance_session: e.target.value as "MORNING" | "AFTERNOON",
                        },
                      }))
                    }
                  >
                    <option value="MORNING">{t("school_profile_page.session_morning")}</option>
                    <option value="AFTERNOON">{t("school_profile_page.session_afternoon")}</option>
                  </select>
                </FormField>

                <FormField
                  label={t("school_profile_page.late_label")}
                  helper={t("school_profile_page.late_helper")}
                >
                  <input
                    type="number"
                    min={0}
                    max={180}
                    className="input-field tabular-nums"
                    value={customDraft.school_preferences.late_cutoff_minutes}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        school_preferences: {
                          ...prev.school_preferences,
                          late_cutoff_minutes: Number(e.target.value) || 0,
                        },
                      }))
                    }
                  />
                </FormField>

                <FormField label={t("school_profile_page.prefix_label")} helper={t("school_profile_page.prefix_helper")}>
                  <input
                    type="text"
                    className="input-field font-mono uppercase"
                    placeholder="ADM"
                    value={customDraft.school_preferences.admissions_prefix}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        school_preferences: {
                          ...prev.school_preferences,
                          admissions_prefix: e.target.value.toUpperCase(),
                        },
                      }))
                    }
                  />
                </FormField>

                <FormField label={t("school_profile_page.receipt_prefix_label")} helper={t("school_profile_page.receipt_prefix_helper")}>
                  <input
                    type="text"
                    className="input-field font-mono"
                    placeholder="RCP-2026-"
                    value={customDraft.school_preferences.receipt_prefix}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        school_preferences: {
                          ...prev.school_preferences,
                          receipt_prefix: e.target.value,
                        },
                      }))
                    }
                  />
                </FormField>

                <FormField
                  label={t("school_profile_page.threshold_label")}
                  helper={t("school_profile_page.threshold_helper")}
                >
                  <input
                    type="number"
                    min={0}
                    step={100}
                    className="input-field tabular-nums"
                    value={customDraft.school_preferences.fee_reminder_threshold_kes}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        school_preferences: {
                          ...prev.school_preferences,
                          fee_reminder_threshold_kes: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                  />
                </FormField>

                <FormField label={t("school_profile_page.sms_sender_label")} helper={t("school_profile_page.sms_sender_helper")}>
                  <input
                    type="text"
                    maxLength={11}
                    className="input-field font-mono uppercase"
                    placeholder="SHULEYETU"
                    value={customDraft.school_preferences.default_sms_sender}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        school_preferences: {
                          ...prev.school_preferences,
                          default_sms_sender: e.target.value.replace(/\s+/g, "").toUpperCase(),
                        },
                      }))
                    }
                  />
                </FormField>
              </div>

              <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/60 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                  checked={customDraft.school_preferences.auto_sms_absence}
                  onChange={(e) =>
                    setCustomDraft((prev) => ({
                      ...prev,
                      school_preferences: {
                        ...prev.school_preferences,
                        auto_sms_absence: e.target.checked,
                      },
                    }))
                  }
                />
                <div>
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.auto_sms_label")}</span>
                  <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">{t("school_profile_page.auto_sms_helper")}</p>
                </div>
              </label>
            </div>

            <div className="card p-6 space-y-5">
              <div>
                <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.report_heading")}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">{t("school_profile_page.report_desc")}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField label={t("school_profile_page.scale_label")} helper={t("school_profile_page.scale_helper")}>
                  <select
                    className="input-field"
                    value={customDraft.report_preferences.default_scale}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        report_preferences: {
                          ...prev.report_preferences,
                          default_scale: e.target.value as "AUTO" | "FOUR_BAND" | "EIGHT_POINT",
                        },
                      }))
                    }
                  >
                    <option value="AUTO">{t("school_profile_page.scale_auto")}</option>
                    <option value="FOUR_BAND">{t("school_profile_page.scale_four")}</option>
                    <option value="EIGHT_POINT">{t("school_profile_page.scale_eight")}</option>
                  </select>
                </FormField>

                <FormField label={t("school_profile_page.closing_label")} helper={t("school_profile_page.closing_helper")}>
                  <input
                    type="text"
                    className="input-field"
                    value={customDraft.report_preferences.default_closing_note}
                    onChange={(e) =>
                      setCustomDraft((prev) => ({
                        ...prev,
                        report_preferences: {
                          ...prev.report_preferences,
                          default_closing_note: e.target.value,
                        },
                      }))
                    }
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  {
                    key: "show_aggregate" as const,
                    label: t("school_profile_page.show_aggregate_label"),
                    desc: t("school_profile_page.show_aggregate_desc"),
                  },
                  {
                    key: "show_position" as const,
                    label: t("school_profile_page.show_position_label"),
                    desc: t("school_profile_page.show_position_desc"),
                  },
                  {
                    key: "auto_teacher_remarks" as const,
                    label: t("school_profile_page.auto_remarks_label"),
                    desc: t("school_profile_page.auto_remarks_desc"),
                  },
                  {
                    key: "show_fee_balance_on_report" as const,
                    label: t("school_profile_page.show_balance_label"),
                    desc: t("school_profile_page.show_balance_desc"),
                  },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 cursor-pointer hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                      checked={customDraft.report_preferences[opt.key]}
                      onChange={(e) =>
                        setCustomDraft((prev) => ({
                          ...prev,
                          report_preferences: {
                            ...prev.report_preferences,
                            [opt.key]: e.target.checked,
                          },
                        }))
                      }
                    />
                    <div>
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{opt.label}</span>
                      <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>

              <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
                <Button variant="primary" type="submit" loading={savingCustom}>
                  {t("school_profile_page.save_defaults_btn")}
                </Button>
              </div>
            </div>
          </form>
        )}

        {/* TAB 3: Staff Role Logic & Permissions */}
        {tab === "roles" && (
          <div className="space-y-4">
            <div className="card p-5 bg-slate-50 dark:bg-slate-900/70">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("school_profile_page.roles_heading")}</h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5 max-w-2xl">{t("school_profile_page.roles_desc")}</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setResetRoleTarget(selectedRole)}
                  disabled={savingCustom}
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  {t("school_profile_page.reset_role_defaults", { role: activeRoleMeta.label })}
                </Button>
              </div>

              {/* Role Picker Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 mt-4">
                {CONFIGURABLE_ROLES.map((r) => {
                  const count = Object.values(customDraft.role_permissions[r.code]).filter(Boolean).length;
                  const active = selectedRole === r.code;
                  return (
                    <button
                      key={r.code}
                      type="button"
                      onClick={() => setSelectedRole(r.code)}
                      className={`text-left p-3 rounded-lg border transition-colors ${
                        active
                          ? "border-brand-800 bg-white dark:bg-slate-800 ring-2 ring-brand-800/15"
                          : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{r.label}</span>
                        <span className="text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">{count}/12</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1 line-clamp-2">{r.summary}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="card p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
                <div>
                  <h3 className="text-body font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
                    {t("school_profile_page.permissions_for", { role: activeRoleMeta.label })}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">{activeRoleMeta.summary}</p>
                </div>
                <Badge variant="info">
                  {t("school_profile_page.enabled_count", { enabled: enabledCount, total: CAPABILITY_CATALOG.length })}
                </Badge>
              </div>

              {CAPABILITY_CATEGORIES.map((category) => {
                const items = CAPABILITY_CATALOG.filter((c) => c.category === category);
                return (
                  <div key={category} className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{category}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {items.map((cap) => {
                        const checked = Boolean(activeRolePerms[cap.key]);
                        return (
                          <label
                            key={cap.key}
                            className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                              checked
                                ? "border-brand-300 bg-brand-50/30"
                                : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                              checked={checked}
                              onChange={() => toggleCapability(selectedRole, cap.key)}
                            />
                            <div className="min-w-0">
                              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 block">{cap.label}</span>
                              <span className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 block mt-0.5 leading-relaxed">{cap.helper}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600">
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                  {t("school_profile_page.role_note")}
                </p>
                <Button
                  variant="primary"
                  loading={savingCustom}
                  onClick={() =>
                    void handleSaveCustomizations(
                      t("school_profile_page.save_role_success_title"),
                      t("school_profile_page.save_role_success_body", { role: activeRoleMeta.label }),
                    )
                  }
                >
                  {t("school_profile_page.save_role_btn")}
                </Button>
              </div>
            </div>
          </div>
        )}

        <ConfirmDialog
          open={Boolean(resetRoleTarget)}
          onClose={() => setResetRoleTarget(null)}
          onConfirm={confirmResetRole}
          variant="warning"
          title={t("school_profile_page.confirm_reset_title", { role: activeRoleMeta.label })}
          description={t("school_profile_page.confirm_reset_desc", { role: activeRoleMeta.label })}
          consequence={t("school_profile_page.confirm_reset_consequence")}
          confirmLabel={t("school_profile_page.confirm_reset_label")}
          loading={savingCustom}
        />
      </div>
    </ErrorBoundary>
  );
}

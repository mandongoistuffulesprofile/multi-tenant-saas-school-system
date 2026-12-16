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
    });
    setLogoPreview(data?.logo_url ?? null);
    setStampPreview(data?.stamp_url ?? null);
    setHeadSigPreview(data?.head_signature_url ?? null);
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
        logo_url: logoPreview,
        stamp_url: stampPreview,
        head_signature_url: headSigPreview,
      };
      const res = await api.patch("/school", payload);
      applySchool(res.data);
      toast("Your school details, stamp, and signature are now updated on all future report cards and fee receipts.", {
        title: "School profile updated",
        type: "success",
      });
    } catch (err: any) {
      toast(err?.response?.data?.message || t("school_profile_page.save_failed"), { type: "error" });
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
      toast(err?.response?.data?.message || "Could not save school customisations. Please try again.", {
        title: "Save failed",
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
      toast(`${roleLabel} permissions were restored to standard Kenyan school defaults.`, {
        title: `${roleLabel} reset`,
        type: "info",
      });
    } catch {
      toast("Failed to reset role permissions on server.", { type: "error" });
    } finally {
      setSavingCustom(false);
    }
  };

  const readImageFile = (file: File | undefined, onDone: (dataUrl: string) => void) => {
    if (!file) return;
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
            <div className="h-6 bg-slate-200 rounded w-1/3" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="h-4 bg-slate-200 rounded w-1/4" />
                  <div className="h-9 bg-slate-100 rounded w-full" />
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
            <h1 className="text-heading text-slate-900">School Settings & Customisation</h1>
            <p className="text-caption mt-1 max-w-2xl">
              Configure your school identity once, set daily staffroom defaults to eliminate repetitive typing, and decide
              what each staff role can open or edit.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={school.status === "ACTIVE" ? "success" : "warning"}>{school.status ?? "ACTIVE"}</Badge>
            <span className="text-xs font-mono text-slate-600 bg-white border border-slate-200 rounded-md px-2.5 py-1">
              {schoolHost(school.subdomain)}
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="border-b border-slate-200 flex flex-wrap gap-1" role="tablist" aria-label="School setting sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "identity"}
            onClick={() => setTab("identity")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === "identity"
                ? "border-brand-800 text-brand-800 bg-white rounded-t-lg"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <Building2 className="w-4 h-4" aria-hidden="true" />
            Identity & Official Documents
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "workflows"}
            onClick={() => setTab("workflows")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === "workflows"
                ? "border-brand-800 text-brand-800 bg-white rounded-t-lg"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <Sliders className="w-4 h-4" aria-hidden="true" />
            Daily Workflow Defaults
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "roles"}
            onClick={() => setTab("roles")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === "roles"
                ? "border-brand-800 text-brand-800 bg-white rounded-t-lg"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            Staff Role Logic & Permissions
          </button>
        </div>

        {/* TAB 1: Identity & Official Documents */}
        {tab === "identity" && (
          <form onSubmit={handleSaveIdentity} className="card p-6 space-y-6">
            <div>
              <h2 className="text-subheading text-slate-900">Ministry & Statutory Details</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                These details are stamped on official CBC report cards, KNEC exports, and parent fee receipts.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField label={t("school_profile_page.school_name")} required helper="Official registered school name shown on headers.">
                <input
                  required
                  className="input-field"
                  value={form.school_name ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, school_name: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.motto")} helper="Optional motto printed beneath the school name on report cards.">
                <input
                  className="input-field italic"
                  placeholder="e.g. Excellence Through Integrity"
                  value={form.school_motto ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, school_motto: e.target.value }))}
                />
              </FormField>

              <FormField
                label={t("school_profile_page.moe_registration_number")}
                helper="Printed on leaving certificates to verify MoE registration."
              >
                <input
                  className="input-field font-mono"
                  placeholder="e.g. MOE/PRI/12839/2018"
                  value={form.moe_registration_number ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, moe_registration_number: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.knec_code")} helper="8-digit KNEC centre code used in Grade 6 KPSEA & Grade 9 KJSEA exports.">
                <input
                  className="input-field font-mono"
                  placeholder="e.g. 20401001"
                  value={form.knec_code ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, knec_code: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.nemis_code")} helper="Used when syncing learner UPI numbers with MoE NEMIS.">
                <input
                  className="input-field font-mono"
                  placeholder="e.g. 01012001"
                  value={form.nemis_code ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, nemis_code: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.kemis_code")} helper="Kenya Education Management Information System institution identifier.">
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
                  <option value="">Select county…</option>
                  {KENYA_COUNTY_NAMES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField label={t("school_profile_page.sub_county")} helper="Automatically filtered by the selected county.">
                {subCountyOptions.length > 0 ? (
                  <select
                    className="input-field"
                    value={form.sub_county ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, sub_county: e.target.value }))}
                  >
                    <option value="">Select sub-county…</option>
                    {subCountyOptions.map((sc) => (
                      <option key={sc} value={sc}>
                        {sc}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input-field"
                    placeholder="e.g. Westlands"
                    value={form.sub_county ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, sub_county: e.target.value }))}
                  />
                )}
              </FormField>

              <FormField label={t("school_profile_page.zone_ward")}>
                <input
                  className="input-field"
                  placeholder="e.g. Kilimani Ward"
                  value={form.zone_ward ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, zone_ward: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.address")}>
                <input
                  className="input-field"
                  placeholder="P.O. Box 12345 - 00100, Nairobi"
                  value={form.address ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                />
              </FormField>

              <FormField label={t("school_profile_page.kra_pin")} helper="Printed on formal tax/fee receipts when requested by sponsors or NGOs.">
                <input
                  className="input-field font-mono"
                  placeholder="e.g. P051234567Z"
                  value={form.kra_pin ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, kra_pin: e.target.value }))}
                />
              </FormField>

              <FormField
                label={t("school_profile_page.mpesa_account_format")}
                helper="Tell parents what to enter as the M-Pesa Paybill Account Number (e.g. Admission No)."
              >
                <select
                  className="input-field"
                  value={form.mpesa_account_format ?? "STUDENT_ADM_NO"}
                  onChange={(e) => setForm((f) => ({ ...f, mpesa_account_format: e.target.value }))}
                >
                  <option value="STUDENT_ADM_NO">Learner Admission No (e.g. DEMO-001)</option>
                  <option value="NEMIS_UPI">NEMIS / KEMIS UPI</option>
                  <option value="INVOICE_NO">Invoice Number (e.g. INV-2026-0001)</option>
                </select>
              </FormField>

              <FormField label={t("school_profile_page.hosts_junior")} helper="Enables Grade 7–9 Junior School learning areas and KJSEA grading.">
                <select
                  className="input-field"
                  value={form.hosts_junior ?? "false"}
                  onChange={(e) => setForm((f) => ({ ...f, hosts_junior: e.target.value }))}
                >
                  <option value="true">Yes — includes Grade 7 to 9 Junior School</option>
                  <option value="false">No — ECDE & Primary (PP1 to Grade 6) only</option>
                </select>
              </FormField>

              <FormField label={t("school_profile_page.default_locale")} helper="Default system language for staff and parent notices.">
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

            {/* Official Stamps & Signatures */}
            <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <label className="label">School Crest / Logo</label>
                <div className="flex items-center gap-3">
                  {logoPreview ? (
                    <img src={logoPreview} alt="School logo" className="w-16 h-16 rounded-lg object-cover border border-slate-200" />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-500">
                      No logo
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setLogoPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600">Appears at top-left of printable report cards & receipts.</p>
              </div>

              <div className="space-y-2">
                <label className="label">Head Teacher Signature</label>
                <div className="flex items-center gap-3">
                  {headSigPreview ? (
                    <img src={headSigPreview} alt="Head signature" className="w-24 h-14 rounded-lg object-contain bg-white border border-slate-200 p-1" />
                  ) : (
                    <div className="w-24 h-14 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-500">
                      No signature
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setHeadSigPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600">Auto-placed on published end-term report cards.</p>
              </div>

              <div className="space-y-2">
                <label className="label">Official School Rubber Stamp</label>
                <div className="flex items-center gap-3">
                  {stampPreview ? (
                    <img src={stampPreview} alt="School stamp" className="w-16 h-16 rounded-lg object-contain bg-white border border-slate-200 p-1" />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-500">
                      No stamp
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:text-xs file:font-medium"
                    onChange={(e) => readImageFile(e.target.files?.[0], setStampPreview)}
                  />
                </div>
                <p className="text-xs text-slate-600">Validates sealed PDF transcripts and bursary statements.</p>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-100">
              <Button variant="primary" type="submit" loading={savingIdentity}>
                Save School Identity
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
                "Daily defaults updated",
                "Teachers and clerks will now see these defaults pre-filled on attendance registers, report cards, and fee reminders.",
              );
            }}
            className="space-y-6"
          >
            <div className="card p-6 space-y-5">
              <div>
                <h2 className="text-subheading text-slate-900">Attendance & Front-Office Presets</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Configure once so teachers do not have to manually re-select session types, admission prefixes, or SMS sender IDs every morning.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  label="Default Attendance Register Session"
                  helper="Pre-selected whenever a teacher opens a new daily register."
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
                    <option value="MORNING">Morning Assembly Session</option>
                    <option value="AFTERNOON">Afternoon Session</option>
                  </select>
                </FormField>

                <FormField
                  label="Late Arrival Cutoff (Minutes after 8:00 AM)"
                  helper="Gate kiosk tags scanned past this window are flagged Late automatically."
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

                <FormField label="Admission Number Prefix" helper="Used to auto-suggest numbers when registering new learners (e.g. ADM-042).">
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

                <FormField label="Fee Receipt Number Prefix" helper="Printed at the start of every Bursar & M-Pesa fee receipt.">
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
                  label="Minimum Arrears for SMS Reminders (KES)"
                  helper="Parents owing less than this amount are skipped during bulk arrears SMS runs."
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

                <FormField label="SMS Sender Name" helper="Shown to parents on SMS alerts (max 11 characters, no spaces).">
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

              <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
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
                  <span className="text-sm font-medium text-slate-900">Notify parent automatically if learner is marked Absent</span>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Sends a polite attendance check SMS after the morning register is submitted.
                  </p>
                </div>
              </label>
            </div>

            <div className="card p-6 space-y-5">
              <div>
                <h2 className="text-subheading text-slate-900">CBC Report Card Customisation</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Applied to every new report template and end-term batch so teachers focus only on learner remarks.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField label="Default CBC Rubric Scale" helper="Auto follows the MoE standard per grade band (4-band or 8-point Junior).">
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
                    <option value="AUTO">Auto by Grade Band (Recommended)</option>
                    <option value="FOUR_BAND">4-Band (EE, ME, AE, BE)</option>
                    <option value="EIGHT_POINT">8-Point KNEC (EE1..BE2)</option>
                  </select>
                </FormField>

                <FormField label="Default Closing / Next-Term Note" helper="Appears at the bottom of generated termly report cards.">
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
                    label: "Show Overall Score / Percentage",
                    desc: "Displays learner aggregate percentage alongside CBC competency bands.",
                  },
                  {
                    key: "show_position" as const,
                    label: "Show Class Position / Rank",
                    desc: "Uncheck to follow KICD formative guidance (competency levels without ranking).",
                  },
                  {
                    key: "auto_teacher_remarks" as const,
                    label: "Suggest CBC Teacher Remarks",
                    desc: "Pre-fills constructive remarks based on EE/ME/AE/BE performance for teachers to edit.",
                  },
                  {
                    key: "show_fee_balance_on_report" as const,
                    label: "Print Next-Term Fee Balance Summary",
                    desc: "Includes current term balance at the footer of parent-facing report cards.",
                  },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-white cursor-pointer hover:border-slate-300"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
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
                      <span className="text-sm font-medium text-slate-900">{opt.label}</span>
                      <p className="text-xs text-slate-600 mt-0.5">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>

              <div className="flex justify-end pt-3 border-t border-slate-100">
                <Button variant="primary" type="submit" loading={savingCustom}>
                  Save Daily Workflow Defaults
                </Button>
              </div>
            </div>
          </form>
        )}

        {/* TAB 3: Staff Role Logic & Permissions */}
        {tab === "roles" && (
          <div className="space-y-4">
            <div className="card p-5 bg-slate-50/70">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-subheading text-slate-900">Tailor Access Per Staff Role</h2>
                  <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                    Decide what teachers, bursars, clerks, and deputies see so each person gets a clean, distraction-free workspace tailored to how your school actually runs.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setResetRoleTarget(selectedRole)}
                  disabled={savingCustom}
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reset {activeRoleMeta.label} Defaults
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
                          ? "border-brand-800 bg-white ring-2 ring-brand-800/15"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900">{r.label}</span>
                        <span className="text-xs font-mono text-slate-600 tabular-nums">{count}/12</span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 line-clamp-2">{r.summary}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="card p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-body font-semibold text-slate-900">
                    Permissions for {activeRoleMeta.label}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">{activeRoleMeta.summary}</p>
                </div>
                <Badge variant="info">
                  {enabledCount} of {CAPABILITY_CATALOG.length} enabled
                </Badge>
              </div>

              {CAPABILITY_CATEGORIES.map((category) => {
                const items = CAPABILITY_CATALOG.filter((c) => c.category === category);
                return (
                  <div key={category} className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-700">{category}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {items.map((cap) => {
                        const checked = Boolean(activeRolePerms[cap.key]);
                        return (
                          <label
                            key={cap.key}
                            className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                              checked
                                ? "border-brand-300 bg-brand-50/30"
                                : "border-slate-200 bg-white hover:border-slate-300"
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                              checked={checked}
                              onChange={() => toggleCapability(selectedRole, cap.key)}
                            />
                            <div className="min-w-0">
                              <span className="text-sm font-medium text-slate-900 block">{cap.label}</span>
                              <span className="text-xs text-slate-600 block mt-0.5 leading-relaxed">{cap.helper}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
                <p className="text-xs text-slate-600">
                  Note: School Administrators always retain full governance access so your school is never locked out.
                </p>
                <Button
                  variant="primary"
                  loading={savingCustom}
                  onClick={() =>
                    void handleSaveCustomizations(
                      "Role permissions saved",
                      `Updated workspace rules for ${activeRoleMeta.label}. Staff signed in with this role will immediately see the updated tools.`,
                    )
                  }
                >
                  Save Role Permissions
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
          title={`Reset ${activeRoleMeta.label} permissions?`}
          description={`This restores the ${activeRoleMeta.label} role back to recommended Kenyan school defaults.`}
          consequence="Any custom capability toggles you enabled or disabled for this role will be replaced immediately."
          confirmLabel="Reset to Defaults"
          loading={savingCustom}
        />
      </div>
    </ErrorBoundary>
  );
}

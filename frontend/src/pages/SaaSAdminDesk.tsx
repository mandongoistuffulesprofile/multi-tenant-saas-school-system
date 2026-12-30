import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link, useNavigate } from "react-router-dom";
import { Building2, Users, CreditCard, UserCog, Check, Copy } from "lucide-react";
import { api } from "../lib/api";
import { beginImpersonation } from "../lib/impersonationSession";
import { platformDomain, schoolHost } from "../lib/platformDomain";
import {
  describeOnboardingProgress,
  formatKESCompact,
  isPlatformInternalTenant,
  parseMoney,
} from "../lib/platform";
import { KENYA_COUNTY_NAMES } from "../data/kenyaLocations";
import { useToast } from "../components/toast/ToastProvider";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import { KPIStatCard, KPIStrip } from "../components/atoms/Card";
import { FormField } from "../components/molecules/FormField";

type WizardField = "name" | "slug" | "email" | "phone";
type WizardErrors = Partial<Record<WizardField, string>>;

interface CreatedTenant {
  tenantId: string;
  subdomain?: string;
  schoolName: string;
  adminEmail: string;
  tempPassword: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface PlanChoice {
  code: string;
  name: string;
  priceTermly: number;
}

// Kept in sync with the seeded plans. The list from /platform/plans replaces it
// as soon as the platform answers.
const FALLBACK_PLANS: PlanChoice[] = [
  { code: "BASIC", name: "Basic", priceTermly: 0 },
  { code: "STANDARD", name: "Standard", priceTermly: 15000 },
  { code: "ENTERPRISE", name: "Enterprise", priceTermly: 45000 },
];

function toPlanChoices(raw: unknown): PlanChoice[] {
  const rows = Array.isArray(raw) ? raw : [];
  return rows
    .filter((p: any) => p && typeof p.plan_code === "string" && p.plan_code && p.is_active !== false)
    .map((p: any) => ({
      code: String(p.plan_code).toUpperCase(),
      name: String(p.name || p.plan_code),
      priceTermly: parseMoney(p.price_termly),
    }))
    .sort((a, b) => a.priceTermly - b.priceTermly);
}

function normalizeSubdomain(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

interface SchoolTenant {
  id: string;
  name: string;
  slug: string;
  county: string;
  category: "PUBLIC_COMPREHENSIVE" | "PRIVATE_ACADEMY";
  learner_count: number;
  staff_count: number;
  license_status: "ACTIVE" | "GRACE_PERIOD" | "SUSPENDED";
  term_subscription_fee: number;
  plan_code: string;
  onboarding_status?: string;
  onboarding_step?: string;
}

function toSchoolTenant(r: any): SchoolTenant {
  const apiFee = parseMoney(r.price_termly);
  return {
    id: r.tenant_id,
    name: r.school_name || r.subdomain,
    slug: r.subdomain || "",
    county: r.county || "",
    category:
      String(r.school_type ?? "").toUpperCase() === "PUBLIC"
        ? "PUBLIC_COMPREHENSIVE"
        : "PRIVATE_ACADEMY",
    learner_count: Number(r.learners ?? r.student_count ?? 0),
    license_status: (r.status || (r.active ? "ACTIVE" : "SUSPENDED")) as SchoolTenant["license_status"],
    term_subscription_fee: apiFee,
    plan_code: String(r.plan_code || r.license_tier || "").toUpperCase(),
    staff_count: Number(r.staff_count ?? 0),
    onboarding_status: r.onboarding_status,
    onboarding_step: r.onboarding_step,
  };
}

export function normalizeKenyanPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, "");
  let national: string;
  if (/^0[17]\d{8}$/.test(digits)) national = digits.slice(1);
  else if (/^[17]\d{8}$/.test(digits)) national = digits;
  else if (/^254[17]\d{8}$/.test(digits)) national = digits.slice(3);
  else return null;
  return `254${national}`;
}

export function describeRegistryAge(ms: number, t: TFunction): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 5) return t("saas_desk.read_now");
  if (seconds < 60) return t("saas_desk.read_seconds", { count: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes === 1 ? t("saas_desk.read_minute") : t("saas_desk.read_minutes", { count: minutes });
}

export const SaaSAdminDesk: React.FC = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [tenants, setTenants] = useState<SchoolTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [createdTenant, setCreatedTenant] = useState<CreatedTenant | null>(null);
  const [copiedPwd, setCopiedPwd] = useState(false);
  const [impTarget, setImpTarget] = useState<SchoolTenant | null>(null);
  const [impReason, setImpReason] = useState("");
  const [impError, setImpError] = useState<string | null>(null);
  const [impBusy, setImpBusy] = useState(false);

  const [pendingStatusChange, setPendingStatusChange] = useState<{
    tenant: SchoolTenant;
    next: "ACTIVE" | "SUSPENDED";
  } | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const [licenseConflict, setLicenseConflict] = useState<{
    id: string;
    name: string;
    desired: "ACTIVE" | "SUSPENDED";
    message: string;
  } | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const loadTenants = useCallback(async () => {
    const res = await api.get("/platform/tenants");
    const rows = Array.isArray(res.data) ? res.data : [];
    const schoolsOnly = rows.filter((r) => !isPlatformInternalTenant(r));
    setTenants(schoolsOnly.map(toSchoolTenant));
    setLastLoadedAt(Date.now());
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(tick);
  }, []);

  // Hold the notifier in a ref. A provider that hands back a new function on
  // every render would otherwise restart the effect and reload without end.
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    let alive = true;
    loadTenants()
      .catch(() => {
        if (alive) toastRef.current("Could not load platform school registry.", { type: "error" });
      })
      .finally(() => alive && setLoading(false));
    const iv = setInterval(() => {
      if (alive) loadTenants().catch(() => {});
    }, 30000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [loadTenants]);

  const [plans, setPlans] = useState<PlanChoice[]>(FALLBACK_PLANS);
  const [wizardData, setWizardData] = useState({
    name: "",
    slug: "",
    county: "Nairobi",
    category: "PUBLIC_COMPREHENSIVE" as "PUBLIC_COMPREHENSIVE" | "PRIVATE_ACADEMY",
    admin_email: "",
    headteacher_name: "",
    headteacher_phone: "",
    plan_code: "STANDARD",
  });
  const [errors, setErrors] = useState<WizardErrors>({});

  // Load the offered plans only when the onboarding dialog opens, so the
  // registry screen does not make an extra request on every paint.
  useEffect(() => {
    if (!isOnboardingOpen) return;
    let alive = true;
    api
      .get("/platform/plans")
      .then((res) => {
        if (!alive) return;
        const choices = toPlanChoices(res.data);
        if (choices.length === 0) return;
        setPlans(choices);
        setWizardData((prev) =>
          choices.some((p) => p.code === prev.plan_code)
            ? prev
            : { ...prev, plan_code: choices[0].code },
        );
      })
      .catch(() => {
        /* keep the fallback plans */
      });
    return () => {
      alive = false;
    };
  }, [isOnboardingOpen]);

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    const schoolName = wizardData.name.trim();
    const subdomain = normalizeSubdomain(wizardData.slug);
    const adminEmail = wizardData.admin_email.trim().toLowerCase();
    const adminPhone = normalizeKenyanPhone(wizardData.headteacher_phone);

    const nextErrors: WizardErrors = {};
    if (!schoolName) nextErrors.name = t("saas_desk.err_name");
    if (!subdomain) nextErrors.slug = t("saas_desk.err_slug");
    else if (subdomain.length < 3 || subdomain.length > 30)
      nextErrors.slug = t("saas_desk.err_slug_long");
    if (!adminEmail) nextErrors.email = t("saas_desk.err_email");
    else if (!EMAIL_PATTERN.test(adminEmail)) nextErrors.email = t("saas_desk.err_email_invalid");
    if (!adminPhone) nextErrors.phone = t("saas_desk.err_phone");

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    try {
      const res = await api.post("/platform/tenants", {
        school_name: schoolName,
        subdomain,
        admin_email: adminEmail,
        admin_phone: adminPhone,
        school_type: wizardData.category === "PUBLIC_COMPREHENSIVE" ? "PUBLIC" : "PRIVATE",
        funding_mode: wizardData.category === "PUBLIC_COMPREHENSIVE" ? "CAPITATION" : "CUSTOM",
        admin_full_name: wizardData.headteacher_name.trim(),
        plan_code: wizardData.plan_code,
        county: wizardData.county || "",
      });
      const created = res.data || {};
      await loadTenants();
      setIsOnboardingOpen(false);
      setWizardData({
        name: "",
        slug: "",
        county: "Nairobi",
        category: "PUBLIC_COMPREHENSIVE",
        admin_email: "",
        headteacher_name: "",
        headteacher_phone: "",
        plan_code: plans.some((p) => p.code === "STANDARD") ? "STANDARD" : plans[0]?.code || "STANDARD",
      });
      setErrors({});
      if (created.tenant_id) {
        setCopiedPwd(false);
        setCreatedTenant({
          tenantId: created.tenant_id,
          subdomain: created.subdomain || subdomain,
          schoolName: created.school_name || schoolName,
          adminEmail: created.admin_email || adminEmail,
          tempPassword: created.temp_password || "",
        });
      } else {
        toast(t("saas_desk.registered", { name: created.school_name || schoolName }), { type: "success" });
      }
    } catch (err: any) {
      toast(err.response?.data?.message || t("saas_desk.register_failed"), { type: "error" });
    }
  };

  const applyLicenseStatus = async (id: string, next: "ACTIVE" | "SUSPENDED", expected: string) => {
    const t0 = tenants.find((item) => item.id === id);
    if (!t0) return;
    setStatusBusy(true);
    try {
      await api.put(`/platform/tenants/${id}/status`, {
        status: next,
        expected_status: expected,
      });
      setLicenseConflict(null);
      setTenants((prev) => prev.map((item) => (item.id === id ? { ...item, license_status: next } : item)));
      toast(
        next === "ACTIVE"
          ? `${t0.name} is active again — staff and parents can sign in.`
          : `${t0.name} has been suspended. All users are locked out until reinstated.`,
        { title: next === "ACTIVE" ? "School activated" : "School suspended", type: next === "ACTIVE" ? "success" : "warning" },
      );
      await loadTenants().catch(() => {});
    } catch (err: any) {
      const status = err?.response?.status;
      const reason = err?.response?.data?.message;
      if (status === 409 && reason) {
        await loadTenants().catch(() => {});
        setLicenseConflict({ id, name: t0.name, desired: next, message: reason });
        return;
      }
      toast(t("saas_desk.licence_failed"), { type: "error" });
    } finally {
      setStatusBusy(false);
      setPendingStatusChange(null);
    }
  };

  const retryLicenseChange = async () => {
    if (!licenseConflict) return;
    const fresh = tenants.find((item) => item.id === licenseConflict.id);
    if (!fresh) {
      setLicenseConflict(null);
      return;
    }
    if (fresh.license_status === licenseConflict.desired) {
      toast(t("saas_desk.already", { name: fresh.name, status: licenseConflict.desired }), { type: "info" });
      setLicenseConflict(null);
      return;
    }
    await applyLicenseStatus(fresh.id, licenseConflict.desired, fresh.license_status);
  };

  const openImpersonation = (t0: SchoolTenant) => {
    setImpTarget(t0);
    setImpReason("");
    setImpError(null);
  };

  const closeImpersonation = () => {
    if (impBusy) return;
    setImpTarget(null);
    setImpReason("");
    setImpError(null);
  };

  const handleLoginAs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impTarget) return;
    const reason = impReason.trim();
    if (reason.length < 10) {
      setImpError(reason ? t("saas_desk.reason_too_short") : t("saas_desk.reason_required"));
      return;
    }
    setImpError(null);
    setImpBusy(true);
    const t0 = impTarget;
    try {
      const started = await beginImpersonation({ tenantId: t0.id, reason });
      toast(`Started audited support session for ${started.schoolName}.`, {
        title: "Support session active",
        type: "info",
      });
      setImpTarget(null);
      setImpBusy(false);
      navigate("/dashboard");
    } catch (err: any) {
      setImpError(err.response?.data?.message || t("saas_desk.impersonation_failed"));
      setImpBusy(false);
    }
  };

  const totalLearners = tenants.reduce((acc, item) => acc + item.learner_count, 0);
  const totalProjectedRevenue = tenants.reduce(
    (acc, item) => (item.license_status === "SUSPENDED" ? acc : acc + item.term_subscription_fee),
    0,
  );
  const totalStaff = tenants.reduce((acc, item) => acc + item.staff_count, 0);

  const filteredTenants = tenants.filter(
    (item) =>
      !search ||
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.slug.toLowerCase().includes(search.toLowerCase()) ||
      item.county.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">{t("saas_desk.breadcrumb")}</p>
          <h1 className="text-display font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("saas_desk.title")}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => setIsOnboardingOpen(true)}>
            + {t("saas_desk.onboard")}
          </Button>
          <Link
            to="/platform/operations"
            className="inline-flex items-center px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 dark:border-slate-600 rounded-lg hover:bg-slate-50 dark:bg-slate-900 transition-colors"
          >
            Operations &amp; health
          </Link>
          <Link
            to="/platform/onboard"
            className="inline-flex items-center px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 dark:border-slate-600 rounded-lg hover:bg-slate-50 dark:bg-slate-900 transition-colors"
          >
            Full onboarding form
          </Link>
        </div>
      </div>

      {/* KPI Strip — high-contrast hairline layout with live trend indicators */}
      {(() => {
        const activeSchools = tenants.filter((item) => item.license_status === "ACTIVE").length;
        const suspendedSchools = tenants.filter((item) => item.license_status === "SUSPENDED").length;
        const activePct = tenants.length > 0 ? Math.round((activeSchools / tenants.length) * 100) : null;
        const avgLearners = tenants.length > 0 ? Math.round(totalLearners / tenants.length) : null;
        const learnerStaffRatio =
          totalLearners > 0 && totalStaff > 0
            ? `1 : ${Math.round(totalLearners / totalStaff)}`
            : null;
        const billingSchools = tenants.filter((item) => item.license_status !== "SUSPENDED").length;

        return (
          <KPIStrip columns={4}>
            <KPIStatCard
              bare
              title={t("saas_desk.metric_schools")}
              value={t("saas_desk.metric_schools_value", { count: tenants.length })}
              tone={suspendedSchools > 0 ? "warning" : tenants.length > 0 ? "success" : "default"}
              progress={activePct}
              trend={
                loading
                  ? { label: "syncing", value: "…", positive: true, direction: "flat" }
                  : suspendedSchools > 0
                    ? { label: "suspended", value: suspendedSchools, positive: false }
                    : tenants.length > 0
                      ? { label: "active", value: activeSchools, positive: true }
                      : undefined
              }
              icon={Building2}
            />
            <KPIStatCard
              bare
              title={t("saas_desk.metric_learners")}
              value={totalLearners.toLocaleString()}
              footnote={avgLearners != null ? `Avg ${avgLearners.toLocaleString()} / school` : undefined}
              icon={Users}
            />
            <KPIStatCard
              bare
              title={t("saas_desk.metric_mrr")}
              value={formatKESCompact(totalProjectedRevenue)}
              subtitle="/term"
              footnote={
                billingSchools > 0
                  ? `${billingSchools} active licence${billingSchools === 1 ? "" : "s"}`
                  : "No active licences"
              }
              icon={CreditCard}
            />
            <KPIStatCard
              bare
              title={t("saas_desk.metric_staff")}
              value={totalStaff.toLocaleString()}
              footnote={learnerStaffRatio ? `Learner ratio ${learnerStaffRatio}` : undefined}
              icon={UserCog}
            />
          </KPIStrip>
        );
      })()}

      {licenseConflict && (
        <div
          role="status"
          className="p-4 bg-warning-50 border border-warning/30 text-warning-700 text-sm rounded-xl flex flex-wrap items-center justify-between gap-3"
        >
          <p>
            <strong className="font-semibold">{licenseConflict.name}</strong> — {licenseConflict.message}
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" onClick={retryLicenseChange}>
              {licenseConflict.desired === "SUSPENDED" ? t("saas_desk.retry_suspend") : t("saas_desk.retry_reinstate")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setLicenseConflict(null)}>
              {t("saas_desk.dismiss")}
            </Button>
          </div>
        </div>
      )}

      {/* Tenants Table */}
      <div className="card">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 flex flex-wrap justify-between items-center gap-3">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{t("saas_desk.registry_title")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("saas_desk.search_placeholder")}
              aria-label={t("saas_desk.search_placeholder")}
              className="input-field w-52 py-1.5 text-xs"
            />
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{t("saas_desk.showing", { count: filteredTenants.length })}</span>
            {lastLoadedAt !== null && (
              <span
                title={t("saas_desk.read_at", { time: new Date(lastLoadedAt).toLocaleTimeString() })}
                className={`text-xs ${now - lastLoadedAt > 60_000 ? "text-warning-700 font-medium" : "text-slate-500 dark:text-slate-400"}`}
              >
                {t("saas_desk.read_prefix")} {describeRegistryAge(now - lastLoadedAt, t)}
                {now - lastLoadedAt > 60_000 ? ` ${t("saas_desk.stale")}` : ""}
              </span>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                loadTenants().catch(() => toast(t("saas_desk.refresh_failed"), { type: "error" }));
              }}
            >
              {t("saas_desk.refresh")}
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900/75 text-xs font-medium text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
              <tr>
                <th className="px-5 py-2.5 font-medium">{t("saas_desk.col_school")}</th>
                <th className="px-5 py-2.5 font-medium">{t("saas_desk.col_county")}</th>
                <th className="px-5 py-2.5 font-medium">{t("saas_desk.col_type")}</th>
                <th className="px-5 py-2.5 font-medium text-right">{t("saas_desk.col_learners")}</th>
                <th className="px-5 py-2.5 font-medium">Setup</th>
                <th className="px-5 py-2.5 font-medium">{t("saas_desk.col_licence")}</th>
                <th className="px-5 py-2.5 font-medium text-right">{t("saas_desk.col_actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTenants.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-500 dark:text-slate-400">
                    {loading ? "Loading schools…" : "No schools match your search."}
                  </td>
                </tr>
              ) : (
                filteredTenants.map((tenant) => {
                  const nextStatus = tenant.license_status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                  const prog = describeOnboardingProgress(tenant.onboarding_status, tenant.onboarding_step);
                  return (
                    <tr key={tenant.id} className="hover:bg-slate-50 dark:bg-slate-900/70 transition-colors">
                      <td className="px-5 py-3.5">
                        <Link
                          to={`/platform/tenants/${tenant.id}`}
                          className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 hover:text-brand-800 hover:underline block"
                        >
                          {tenant.name}
                        </Link>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{schoolHost(tenant.slug)}</div>
                      </td>
                      <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{tenant.county || "—"}</td>
                      <td className="px-5 py-3.5">
                        <Badge variant="default">
                          {tenant.category === "PUBLIC_COMPREHENSIVE"
                            ? t("saas_desk.type_public")
                            : t("saas_desk.type_private")}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 dark:text-slate-50">
                        {tenant.learner_count.toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 min-w-[150px]">
                        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                          <span>{prog.label}</span>
                          <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{prog.percent}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              prog.variant === "success"
                                ? "bg-success"
                                : prog.variant === "info"
                                  ? "bg-brand-800"
                                  : prog.variant === "warning"
                                    ? "bg-warning"
                                    : "bg-slate-300 dark:bg-slate-600"
                            }`}
                            style={{ width: `${prog.percent}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <button
                          type="button"
                          onClick={() => setPendingStatusChange({ tenant, next: nextStatus })}
                          title="Click to change school access status"
                          className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 rounded"
                        >
                          <Badge
                            variant={
                              tenant.license_status === "ACTIVE"
                                ? "success"
                                : tenant.license_status === "GRACE_PERIOD"
                                  ? "warning"
                                  : "danger"
                            }
                          >
                            {tenant.license_status === "ACTIVE"
                              ? t("saas_desk.licence_active")
                              : tenant.license_status === "GRACE_PERIOD"
                                ? t("saas_desk.licence_grace")
                                : t("saas_desk.licence_suspended")}
                          </Badge>
                        </button>
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/platform/tenants/${encodeURIComponent(tenant.id)}/setup`}
                            className="inline-flex items-center h-8 px-3 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 dark:border-slate-600 hover:bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 dark:text-slate-50 rounded-lg transition-colors"
                          >
                            {t("saas_desk.setup")}
                          </Link>
                          <Button size="sm" variant="secondary" onClick={() => openImpersonation(tenant)}>
                            {t("saas_desk.login_as")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Licence Status Change */}
      <ConfirmDialog
        open={Boolean(pendingStatusChange)}
        onClose={() => setPendingStatusChange(null)}
        onConfirm={() => {
          if (pendingStatusChange) {
            void applyLicenseStatus(
              pendingStatusChange.tenant.id,
              pendingStatusChange.next,
              pendingStatusChange.tenant.license_status,
            );
          }
        }}
        loading={statusBusy}
        variant={pendingStatusChange?.next === "SUSPENDED" ? "danger" : "primary"}
        requireTypedMatch={
          pendingStatusChange?.next === "SUSPENDED" ? pendingStatusChange.tenant.slug : undefined
        }
        title={
          pendingStatusChange?.next === "SUSPENDED"
            ? `Suspend ${pendingStatusChange.tenant.name}?`
            : `Reinstate ${pendingStatusChange?.tenant.name}?`
        }
        description={
          pendingStatusChange?.next === "SUSPENDED"
            ? "Suspending this school immediately blocks sign-in for its Head Teacher, teachers, bursar, and parents."
            : "Reinstating restores immediate access for all existing school staff and parents."
        }
        consequence={
          pendingStatusChange?.next === "SUSPENDED"
            ? "All learner records, fee balances, and assessments stay safely stored until reinstated."
            : undefined
        }
        confirmLabel={pendingStatusChange?.next === "SUSPENDED" ? "Suspend School" : "Reinstate School"}
      />

      {/* Audited Impersonation Dialog */}
      <Dialog
        open={Boolean(impTarget)}
        onClose={closeImpersonation}
        title={t("saas_desk.impersonation_title")}
        className="max-w-lg"
      >
        {impTarget && (
          <form onSubmit={handleLoginAs} className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("saas_desk.impersonation_scope", { name: impTarget.name })}</p>
            <FormField
              label={t("saas_desk.reason_label")}
              required
              error={impError ?? undefined}
              helper={t("saas_desk.reason_help")}
            >
              <textarea
                id="imp-reason"
                autoFocus
                rows={3}
                value={impReason}
                onChange={(e) => {
                  setImpReason(e.target.value);
                  if (impError) setImpError(null);
                }}
                disabled={impBusy}
                placeholder={t("saas_desk.reason_placeholder")}
                className="input-field resize-y"
              />
            </FormField>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button type="button" variant="secondary" onClick={closeImpersonation} disabled={impBusy}>
                {t("saas_desk.cancel")}
              </Button>
              <Button type="submit" loading={impBusy}>
                {impBusy ? t("saas_desk.starting") : t("saas_desk.start_session")}
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Register New School Dialog */}
      <Dialog
        open={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        title={t("saas_desk.wizard_title")}
        className="max-w-xl"
      >
        <form onSubmit={handleCreateTenant} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("saas_desk.wizard_subtitle")}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <FormField label={t("saas_desk.field_name")} required error={errors.name}>
                <input
                  required
                  value={wizardData.name}
                  onChange={(e) =>
                    setWizardData({
                      ...wizardData,
                      name: e.target.value,
                      slug: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-"),
                    })
                  }
                  placeholder={t("saas_desk.name_placeholder")}
                  className="input-field"
                />
              </FormField>
            </div>

            <FormField label={t("saas_desk.field_slug")} required error={errors.slug}>
              <div className="flex items-center">
                <input
                  required
                  value={wizardData.slug}
                  onChange={(e) => {
                    setWizardData({ ...wizardData, slug: e.target.value });
                    if (errors.slug) setErrors({ ...errors, slug: undefined });
                  }}
                  placeholder="kilimani"
                  className="input-field rounded-r-none font-mono"
                />
                <span className="bg-slate-100 dark:bg-slate-800 border border-l-0 border-slate-300 dark:border-slate-700 dark:border-slate-600 px-2.5 py-2 rounded-r-lg text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 font-mono whitespace-nowrap">
                  .{platformDomain}
                </span>
              </div>
            </FormField>

            <FormField label={t("saas_desk.field_county")}>
              <select
                value={wizardData.county}
                onChange={(e) => setWizardData({ ...wizardData, county: e.target.value })}
                className="input-field"
              >
                {KENYA_COUNTY_NAMES.map((county) => (
                  <option key={county} value={county}>
                    {county} County
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label={t("saas_desk.field_type")}>
              <select
                value={wizardData.category}
                onChange={(e) => setWizardData({ ...wizardData, category: e.target.value as any })}
                className="input-field"
              >
                <option value="PUBLIC_COMPREHENSIVE">{t("saas_desk.type_option_public")}</option>
                <option value="PRIVATE_ACADEMY">{t("saas_desk.type_option_private")}</option>
              </select>
            </FormField>

            <FormField label={t("saas_desk.field_headteacher")} required>
              <input
                required
                value={wizardData.headteacher_name}
                onChange={(e) => setWizardData({ ...wizardData, headteacher_name: e.target.value })}
                placeholder={t("saas_desk.headteacher_placeholder")}
                className="input-field"
              />
            </FormField>

            <FormField label={t("saas_desk.field_phone")} required error={errors.phone} helper="Kenyan mobile format: 0712 345 678">
              <input
                required
                type="tel"
                inputMode="tel"
                value={wizardData.headteacher_phone}
                onChange={(e) => {
                  setWizardData({ ...wizardData, headteacher_phone: e.target.value });
                  if (errors.phone) setErrors({ ...errors, phone: undefined });
                }}
                placeholder="0712 345 678"
                className="input-field font-mono"
              />
            </FormField>

            <FormField label={t("saas_desk.field_email")} required error={errors.email} helper={t("saas_desk.email_help")}>
              <input
                type="email"
                required
                value={wizardData.admin_email}
                onChange={(e) => {
                  setWizardData({ ...wizardData, admin_email: e.target.value });
                  if (errors.email) setErrors({ ...errors, email: undefined });
                }}
                placeholder="head@school.ac.ke"
                className="input-field font-mono"
              />
            </FormField>

            <FormField label={t("saas_desk.field_plan")}>
              <select
                value={wizardData.plan_code}
                onChange={(e) => setWizardData({ ...wizardData, plan_code: e.target.value })}
                className="input-field"
              >
                {plans.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.code} — {plan.name}
                    {plan.priceTermly > 0 ? ` (${formatKESCompact(plan.priceTermly)}/term)` : " (free)"}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-3 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 space-y-1">
            <p>{t("saas_desk.setup_note_1")}</p>
            <p>{t("saas_desk.setup_note_2")}</p>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
            <Button type="button" variant="secondary" onClick={() => setIsOnboardingOpen(false)}>
              {t("saas_desk.cancel")}
            </Button>
            <Button type="submit">{t("saas_desk.provision")}</Button>
          </div>
        </form>
      </Dialog>

      {/* Created School Handoff Credentials Dialog */}
      <Dialog
        open={Boolean(createdTenant)}
        onClose={() => setCreatedTenant(null)}
        title={t("saas_desk.created_title")}
        className="max-w-lg"
      >
        {createdTenant && (
          <div className="space-y-4 text-sm">
            <p className="text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 font-medium">{createdTenant.schoolName}</p>
            <div className="rounded-lg border border-warning/30 bg-warning-50 p-3 text-xs text-warning-700">
              The temporary password below is shown only once. Copy it now and share it privately with the school
              administrator; it cannot be retrieved again.
            </div>
            {createdTenant.subdomain && (
              <div>
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">Sign-in URL</span>
                <div className="font-mono text-slate-900 dark:text-slate-100 dark:text-slate-50 break-all">
                  https://{schoolHost(createdTenant.subdomain)}
                </div>
              </div>
            )}
            <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 rounded-lg space-y-1 text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              <p className="font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">How the school admin signs in</p>
              <ol className="list-decimal list-inside space-y-0.5">
                <li>Open the sign-in URL above</li>
                <li>Username / email: {createdTenant.adminEmail}</li>
                <li>Password: the temporary password below (shown once)</li>
                <li>Change the password on first sign-in</li>
              </ol>
            </div>
            <div>
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">{t("saas_desk.administrator")}</span>
              <div className="font-mono text-slate-900 dark:text-slate-100 dark:text-slate-50">{createdTenant.adminEmail}</div>
            </div>
            <div>
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-1">{t("saas_desk.temp_password_label")}</span>
              <div className="flex items-center gap-2">
                <div className="flex-1 font-mono text-base font-semibold text-success bg-success-50 border border-success/30 rounded-lg p-3 select-all">
                  {createdTenant.tempPassword || "—"}
                </div>
                {createdTenant.tempPassword && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(createdTenant.tempPassword);
                        setCopiedPwd(true);
                        setTimeout(() => setCopiedPwd(false), 2500);
                      } catch {
                        /* ignore */
                      }
                    }}
                  >
                    {copiedPwd ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedPwd ? "Copied" : "Copy"}
                  </Button>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t("saas_desk.temp_password_help")}</p>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{t("saas_desk.next_step")}</p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button variant="secondary" onClick={() => setCreatedTenant(null)}>
                {t("saas_desk.later")}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const tenantId = createdTenant.tenantId;
                  setCreatedTenant(null);
                  navigate(`/platform/tenants/${encodeURIComponent(tenantId)}/setup`);
                }}
              >
                {t("saas_desk.go_to_setup")} →
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};

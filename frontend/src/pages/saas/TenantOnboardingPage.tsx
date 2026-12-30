import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Check, CheckCircle2, Copy, AlertTriangle } from "lucide-react";
import Card from "../../components/atoms/Card";
import Input from "../../components/atoms/Input";
import Button from "../../components/atoms/Button";
import Badge from "../../components/atoms/Badge";
import { api } from "../../lib/api";
import { platformDomain } from "../../lib/platformDomain";
import { formatKESCompact, parseMoney } from "../../lib/platform";
import type { Plan } from "../../lib/types";
import { KenyaValidators } from "../../utils/kenyaValidators";

const KENYA_COUNTIES = [
  "Mombasa", "Kwale", "Kilifi", "Tana River", "Lamu", "Taita-Taveta",
  "Garissa", "Wajir", "Mandera", "Marsabit", "Isiolo", "Meru",
  "Tharaka-Nithi", "Embu", "Kitui", "Machakos", "Makueni", "Nyandarua",
  "Nyeri", "Kirinyaga", "Murang'a", "Kiambu", "Turkana", "West Pokot",
  "Samburu", "Trans Nzoia", "Uasin Gishu", "Elgeyo-Marakwet", "Nandi",
  "Baringo", "Laikipia", "Nakuru", "Narok", "Kajiado", "Kericho",
  "Bomet", "Kakamega", "Vihiga", "Bungoma", "Busia", "Siaya",
  "Kisumu", "Homa Bay", "Migori", "Kisii", "Nyamira", "Nairobi",
];

interface PlanOption {
  code: string;
  title: string;
  description: string;
  priceTermly: number;
  maxLearners: number;
  maxStaff: number;
  features: string[];
  recommended?: boolean;
}

const FALLBACK_PLANS: PlanOption[] = [
  {
    code: "STARTER",
    title: "Starter School",
    description: "Small primary and pre-primary schools",
    priceTermly: 22500,
    maxLearners: 300,
    maxStaff: 30,
    features: ["Up to 300 learners", "Attendance & CBC assessment", "M-Pesa Paybill reconciliation"],
  },
  {
    code: "STANDARD",
    title: "Standard School",
    description: "Growing comprehensive schools",
    priceTermly: 45000,
    maxLearners: 800,
    maxStaff: 80,
    features: ["Up to 800 learners", "Full CBC & fee management", "SMS notices & audit logs"],
    recommended: true,
  },
  {
    code: "ENTERPRISE",
    title: "Enterprise Academy",
    description: "Large schools & multi-campus BOMs",
    priceTermly: 67500,
    maxLearners: 3000,
    maxStaff: 250,
    features: ["Up to 3,000 learners", "Gate RFID kiosk & KNEC export", "Compliance pack & priority SLA"],
  },
];

function humanizeFeatureKey(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function parseFeatures(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    return Object.entries(record)
      .filter(([, value]) => value !== false && value != null && value !== 0 && value !== "")
      .map(([key]) => humanizeFeatureKey(key));
  }
  if (typeof raw === "string") {
    try {
      return parseFeatures(JSON.parse(raw));
    } catch {
      return raw.split(",").map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

function toPlanOption(p: Plan): PlanOption {
  const code = String(p.plan_code || "").toUpperCase();
  return {
    code,
    title: p.name || code,
    description: p.description || "",
    priceTermly: parseMoney(p.price_termly),
    maxLearners: Number(p.max_learners ?? 0),
    maxStaff: Number(p.max_staff ?? 0),
    features: parseFeatures(p.features),
    recommended: code === "STANDARD",
  };
}

interface CreatedTenant {
  tenant_id?: string;
  school_name?: string;
  subdomain?: string;
  plan_code?: string;
  temp_password?: string;
}

function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } } };
  return e?.response?.data?.message || fallback;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function TenantOnboardingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdTenant, setCreatedTenant] = useState<CreatedTenant | null>(null);
  const [copied, setCopied] = useState(false);
  const [plans, setPlans] = useState<PlanOption[]>(FALLBACK_PLANS);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [form, setForm] = useState({
    school_name: "",
    subdomain: "",
    county: "",
    school_type: "PUBLIC" as "PUBLIC" | "PRIVATE" | "SNE",
    funding_mode: "CAPITATION" as "CAPITATION" | "PUBLIC" | "PRIVATE" | "CUSTOM",
    admin_full_name: "",
    admin_email: "",
    admin_phone: "",
    plan_code: "STANDARD",
  });
  const [subdomainTouched, setSubdomainTouched] = useState(false);
  const [filteredCounties, setFilteredCounties] = useState<string[]>(KENYA_COUNTIES);
  const [countyDropdownOpen, setCountyDropdownOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<Plan[]>("/platform/plans")
      .then((res) => {
        if (!alive) return;
        const active = (Array.isArray(res.data) ? res.data : [])
          .filter((p) => p.is_active !== false)
          .map(toPlanOption)
          .sort((a, b) => a.priceTermly - b.priceTermly);
        if (active.length > 0) {
          setPlans(active);
          setForm((prev) =>
            active.some((p) => p.code === prev.plan_code)
              ? prev
              : { ...prev, plan_code: active[0].code },
          );
        }
      })
      .catch(() => {
        /* keep fallback catalog */
      })
      .finally(() => {
        if (alive) setPlansLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (form.school_name && !subdomainTouched) {
      setForm((prev) => ({ ...prev, subdomain: slugify(prev.school_name) }));
    }
  }, [form.school_name, subdomainTouched]);

  const handleSchoolTypeChange = (schoolType: "PUBLIC" | "PRIVATE" | "SNE") => {
    const defaultFunding = schoolType === "PRIVATE" ? "CUSTOM" : "CAPITATION";
    setForm((prev) => ({ ...prev, school_type: schoolType, funding_mode: defaultFunding }));
  };

  const handleCountySearch = (value: string) => {
    const filtered = KENYA_COUNTIES.filter((c) =>
      c.toLowerCase().includes(value.toLowerCase()),
    );
    setFilteredCounties(filtered);
    setCountyDropdownOpen(true);
  };

  const handleCountySelect = (county: string) => {
    setForm((prev) => ({ ...prev, county }));
    setCountyDropdownOpen(false);
  };

  const handlePhoneChange = (value: string) => {
    const cleaned = value.replace(/\D/g, "");
    setForm((prev) => ({ ...prev, admin_phone: cleaned }));
  };

  const handleCopyPassword = async () => {
    if (!createdTenant?.temp_password) return;
    try {
      await navigator.clipboard.writeText(createdTenant.temp_password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* fallback: input is select-all */
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProcessing(true);
    setError(null);
    try {
      const normalizedPhone = KenyaValidators.normalizePhone(form.admin_phone);
      const res = await api.post<CreatedTenant>("/platform/tenants", {
        school_name: form.school_name.trim(),
        subdomain: slugify(form.subdomain),
        county: form.county.trim(),
        school_type: form.school_type,
        funding_mode: form.funding_mode,
        admin_full_name: form.admin_full_name.trim(),
        admin_email: form.admin_email.trim().toLowerCase(),
        admin_phone: normalizedPhone,
        plan_code: form.plan_code,
      });
      setCreatedTenant(res.data);
    } catch (err: unknown) {
      setError(
        apiErrorMessage(
          err,
          t("errors.failed_to_create_tenant", { defaultValue: "Failed to create school" }),
        ),
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleCancel = () => {
    navigate("/platform/tenants");
  };

  const handleReset = () => {
    setForm({
      school_name: "",
      subdomain: "",
      county: "",
      school_type: "PUBLIC",
      funding_mode: "CAPITATION",
      admin_full_name: "",
      admin_email: "",
      admin_phone: "",
      plan_code: plans.some((p) => p.code === "STANDARD") ? "STANDARD" : plans[0]?.code || "STANDARD",
    });
    setSubdomainTouched(false);
    setCopied(false);
    setError(null);
    setCreatedTenant(null);
  };

  if (createdTenant) {
    const schoolUrl = `${createdTenant.subdomain || slugify(form.subdomain)}.${platformDomain}`;
    return (
      <div className="max-w-xl mx-auto py-6 space-y-5">
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-success/30 bg-success-50 p-4 text-success"
        >
          <CheckCircle2 className="h-5 w-5 text-success shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold text-sm">
              {t("saas.tenant_created", { defaultValue: "School created successfully" })}
            </p>
            <p className="text-xs text-success/90 mt-0.5">
              Complete the setup wizard to add academic dates, classes, and fee structures before handoff.
            </p>
          </div>
        </div>

        <Card className="p-6 space-y-5">
          <div className="space-y-1">
            <h1 className="text-heading font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {createdTenant.school_name || form.school_name}
            </h1>
            <p className="text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{schoolUrl}</p>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-4">
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Plan</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 mt-0.5">
                {createdTenant.plan_code || form.plan_code}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">School admin</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 mt-0.5 break-all">{form.admin_email}</dd>
            </div>
          </dl>

          <div className="p-4 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 dark:border-slate-600 rounded-xl space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">How the school admin signs in</p>
            <ol className="text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 space-y-1 list-decimal list-inside">
              <li>Open <span className="font-mono font-medium">{schoolUrl}</span></li>
              <li>Username / email: <span className="font-mono font-medium break-all">{form.admin_email}</span></li>
              <li>Password: the temporary password below (shown once)</li>
              <li>Change the password on first sign-in</li>
            </ol>
          </div>

          {createdTenant.temp_password && (
            <div className="p-4 bg-warning-50 border border-warning/30 rounded-xl space-y-2">
              <p className="text-xs font-semibold text-warning-700">
                Temporary admin password (shown once)
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-[160px] bg-white dark:bg-slate-800 px-3 py-2 rounded-lg border border-warning/40 font-mono text-base font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 select-all">
                  {createdTenant.temp_password}
                </code>
                <Button type="button" variant="secondary" size="sm" onClick={handleCopyPassword}>
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </>
                  )}
                </Button>
              </div>
              <p className="text-xs text-warning-700">
                Share this privately with the school administrator. They will be asked to change it after handoff.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
            <Button
              variant="primary"
              onClick={() =>
                navigate(
                  `/platform/tenants/${encodeURIComponent(createdTenant.tenant_id || slugify(form.subdomain))}/setup`,
                )
              }
            >
              Continue setup
            </Button>
            <Button variant="secondary" onClick={() => navigate("/platform/tenants")}>
              View schools
            </Button>
            <Button variant="ghost" onClick={handleReset}>
              {t("saas.onboard_another", { defaultValue: "Onboard another" })}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="space-y-1">
        <nav className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400" aria-label="Breadcrumb">
          <Link to="/platform/tenants" className="hover:text-brand-800 transition-colors">
            {t("saas.tenants", { defaultValue: "Tenants" })}
          </Link>
          <span aria-hidden="true">/</span>
          <span className="text-slate-900 dark:text-slate-100 dark:text-slate-50 font-medium">
            {t("saas.onboard", { defaultValue: "Tenant Onboarding" })}
          </span>
        </nav>
        <h1 className="text-display font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
          {t("saas.onboard", { defaultValue: "Onboard New School" })}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          Create a school workspace, assign its primary administrator, and choose a termly plan.
        </p>
      </div>

      {error && (
        <div
          className="flex items-start gap-2.5 p-3.5 bg-danger-50 text-danger text-sm rounded-xl border border-danger/30"
          role="alert"
        >
          <AlertTriangle className="h-4 w-4 text-danger shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card className="p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-md bg-brand-100 flex items-center justify-center text-brand-800 font-semibold text-xs">
              1
            </span>
            <h2 className="text-heading font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {t("saas.school_details", { defaultValue: "School Identity" })}
            </h2>
          </div>
          <div className="border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-5 space-y-4">
            <div>
              <label className="label block mb-1" htmlFor="school_name">
                {t("common.school_name", { defaultValue: "School Name" })}
              </label>
              <Input
                id="school_name"
                value={form.school_name}
                onChange={(e) => setForm({ ...form, school_name: e.target.value })}
                placeholder={t("common.school_name_placeholder", {
                  defaultValue: "e.g., St. Mary's Primary School",
                })}
                required
                fullWidth
              />
            </div>

            <div>
              <label className="label block mb-1" htmlFor="subdomain">
                {t("common.subdomain", { defaultValue: "School Address (Subdomain)" })}
              </label>
              <div className="flex items-stretch">
                <Input
                  id="subdomain"
                  value={form.subdomain}
                  onChange={(e) => {
                    setForm({ ...form, subdomain: e.target.value.toLowerCase() });
                    setSubdomainTouched(true);
                  }}
                  onBlur={() => setSubdomainTouched(true)}
                  placeholder={t("common.subdomain_placeholder", { defaultValue: "school-name" })}
                  required
                  fullWidth
                  className="rounded-r-none font-mono"
                />
                <span className="inline-flex items-center px-3 rounded-r-lg border border-l-0 border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 whitespace-nowrap">
                  .{platformDomain}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t("common.subdomain_hint", {
                  defaultValue: "Auto-generated from the school name. Must be unique across Termly.",
                })}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="label block mb-1" htmlFor="county">
                  {t("common.county", { defaultValue: "County" })}
                </label>
                <div className="relative">
                  <Input
                    id="county"
                    value={form.county}
                    onChange={(e) => {
                      setForm({ ...form, county: e.target.value });
                      handleCountySearch(e.target.value);
                    }}
                    onFocus={() => handleCountySearch(form.county)}
                    onBlur={() => setTimeout(() => setCountyDropdownOpen(false), 200)}
                    placeholder={t("common.county_placeholder", { defaultValue: "Select county" })}
                    required
                    fullWidth
                  />
                  {countyDropdownOpen && filteredCounties.length > 0 && (
                    <ul className="absolute z-10 w-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 rounded-lg shadow-lg max-h-56 overflow-auto text-sm">
                      {filteredCounties.map((county) => (
                        <li
                          key={county}
                          className="px-3.5 py-2 hover:bg-slate-50 dark:bg-slate-900 cursor-pointer text-slate-800 dark:text-slate-100 dark:text-slate-50"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleCountySelect(county);
                          }}
                        >
                          {county}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div>
                <label className="label block mb-1" htmlFor="school_type">
                  School Type
                </label>
                <select
                  id="school_type"
                  value={form.school_type}
                  onChange={(e) =>
                    handleSchoolTypeChange(e.target.value as "PUBLIC" | "PRIVATE" | "SNE")
                  }
                  className="input-field"
                >
                  <option value="PUBLIC">Public / Comprehensive</option>
                  <option value="PRIVATE">Private Academy</option>
                  <option value="SNE">Special Needs (SNE)</option>
                </select>
              </div>

              <div>
                <label className="label block mb-1" htmlFor="funding_mode">
                  Funding Model
                </label>
                <select
                  id="funding_mode"
                  value={form.funding_mode}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      funding_mode: e.target.value as "CAPITATION" | "PUBLIC" | "PRIVATE" | "CUSTOM",
                    })
                  }
                  className="input-field"
                >
                  <option value="CAPITATION">Government capitation</option>
                  <option value="PUBLIC">Public fees & grants</option>
                  <option value="PRIVATE">Tuition & private fees</option>
                  <option value="CUSTOM">Custom billing</option>
                </select>
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <span className="w-6 h-6 rounded-md bg-brand-100 flex items-center justify-center text-brand-800 font-semibold text-xs">
              2
            </span>
            <h2 className="text-heading font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {t("saas.admin_user", { defaultValue: "Primary School Admin" })}
            </h2>
          </div>
          <div className="border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-5 space-y-4">
            <div>
              <label className="label block mb-1" htmlFor="admin_full_name">
                {t("common.admin_full_name", { defaultValue: "Full Name" })}
              </label>
              <Input
                id="admin_full_name"
                value={form.admin_full_name}
                onChange={(e) => setForm({ ...form, admin_full_name: e.target.value })}
                placeholder={t("common.admin_full_name_placeholder", {
                  defaultValue: "e.g., Jane Wanjiku",
                })}
                required
                fullWidth
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Used on the audit trail and school handoff records.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="label block mb-1" htmlFor="admin_email">
                  {t("common.email", { defaultValue: "Email Address" })}
                </label>
                <Input
                  id="admin_email"
                  type="email"
                  value={form.admin_email}
                  onChange={(e) => setForm({ ...form, admin_email: e.target.value })}
                  placeholder={t("auth.email_placeholder", { defaultValue: "head@school.ac.ke" })}
                  required
                  fullWidth
                />
              </div>

              <div>
                <label className="label block mb-1" htmlFor="admin_phone">
                  {t("common.phone", { defaultValue: "Phone Number" })}
                </label>
                <div className="flex items-stretch">
                  <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                    +254
                  </span>
                  <Input
                    id="admin_phone"
                    type="tel"
                    value={form.admin_phone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    placeholder={t("auth.phone_placeholder", { defaultValue: "712345678" })}
                    required
                    fullWidth
                    className="rounded-l-none font-mono"
                  />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Kenyan mobile number. Country code (+254) is added automatically.
                </p>
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-md bg-brand-100 flex items-center justify-center text-brand-800 font-semibold text-xs">
                3
              </span>
              <h2 className="text-heading font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {t("saas.plan", { defaultValue: "Subscription Plan" })}
              </h2>
            </div>
            {!plansLoaded && <span className="text-xs text-slate-500 dark:text-slate-400">Loading plans…</span>}
          </div>
          <div className="border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-5">
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-4">
              Select a termly billing plan matching the school’s enrolment. You can change plans later under Subscriptions.
            </p>
            <div
              className="grid grid-cols-1 md:grid-cols-3 gap-4"
              role="radiogroup"
              aria-label="Subscription plans"
            >
              {plans.map((plan) => {
                const selected = form.plan_code === plan.code;
                return (
                  <label
                    key={plan.code}
                    className={`relative cursor-pointer p-4 rounded-xl border transition-colors ${
                      selected
                        ? "border-brand-800 ring-1 ring-brand-800 bg-brand-50/30"
                        : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                    }`}
                  >
                    <input
                      type="radio"
                      name="plan_code"
                      value={plan.code}
                      checked={selected}
                      onChange={() => setForm({ ...form, plan_code: plan.code })}
                      className="sr-only"
                    />
                    {plan.recommended && (
                      <div className="mb-2">
                        <Badge variant="success">Recommended</Badge>
                      </div>
                    )}
                    <div className="space-y-3">
                      <div>
                        <h3 className="font-semibold text-base text-slate-900 dark:text-slate-100 dark:text-slate-50">{plan.title}</h3>
                        {plan.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{plan.description}</p>
                        )}
                      </div>
                      <p className="text-xl font-bold text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">
                        {plan.priceTermly === 0 ? (
                          <span className="text-success">Free</span>
                        ) : (
                          <>
                            {formatKESCompact(plan.priceTermly)}
                            <span className="text-xs font-normal text-slate-500 dark:text-slate-400"> /term</span>
                          </>
                        )}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">
                        Up to {plan.maxLearners.toLocaleString()} learners · {plan.maxStaff} staff
                      </p>
                      {plan.features.length > 0 && (
                        <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-2.5">
                          {plan.features.map((feature, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <Check
                                className="w-3.5 h-3.5 text-success shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                              <span>{feature}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </Card>

        <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 pt-4">
          <Button type="button" variant="ghost" onClick={handleCancel}>
            {t("common.cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button variant="primary" type="submit" loading={processing} size="lg">
            {t("common.create_and_invite", { defaultValue: "Create School" })}
          </Button>
        </div>
      </form>
    </div>
  );
}
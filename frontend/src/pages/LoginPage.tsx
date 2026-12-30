import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Eye, EyeOff, Lock } from "lucide-react";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { useToast } from "../components/toast/ToastProvider";
import RoleCard from "../components/atoms/RoleCard";
import { formatTermDates, type TenantMembership } from "../components/molecules/TenantSwitcher";
import { getActiveTenantSubdomain } from "../utils/tenantResolver";

type Stage = "login" | "pick-school";

type Membership = TenantMembership;

export default function LoginPage() {
  const [stage, setStage] = useState<Stage>("login");
  // A school opens its own subdomain, so the code comes from the address and
  // is locked. Staff on the platform address may type a school code.
  const [hostedSchool] = useState(() => getActiveTenantSubdomain());
  const [showSchoolCode, setShowSchoolCode] = useState(() => hostedSchool !== "");
  const [tenantCode, setTenantCode] = useState(() => hostedSchool);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [requiresPreAuthSelection, setRequiresPreAuthSelection] = useState(false);
  const [schools, setSchools] = useState<Membership[]>([]);
  const [schoolLinks, setSchoolLinks] = useState<
    { school_name?: string; subdomain: string; url?: string }[]
  >([]);
  const [error, setError] = useState("");
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { setAuth, roles, clearAuth } = useAuthStore();
  const { toast } = useToast();
  const [showPassword, setShowPassword] = useState(false);
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem("app_lang") || i18n.language || "en";
    } catch {
      return "en";
    }
  });

  const toggleLang = () => {
    const next = lang === "en" ? "sw" : "en";
    setLang(next);
    try {
      localStorage.setItem("app_lang", next);
    } catch {
      /* ignore */
    }
    i18n.changeLanguage(next);
  };

  const routeByRole = (roleList: string[]) => {
    if (roleList.includes("SAAS_ADMIN") || roleList.includes("SUPER_ADMIN")) {
      navigate("/platform/operations", { replace: true });
    } else if (roleList.includes("TEACHER")) {
      navigate("/teacher/classes", { replace: true });
    } else if (roleList.includes("PARENT") || roleList.includes("GUARDIAN")) {
      navigate("/parent", { replace: true });
    } else {
      navigate("/dashboard", { replace: true });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSchoolLinks([]);
    try {
      const payload: Record<string, string> = {
        identifier: username.trim() || tenantCode.trim(),
        password,
      };
      // A school host always sends its own school, even if the field was
      // tampered with. The API also enforces the host.
      const schoolCode = hostedSchool || tenantCode.trim();
      if (schoolCode) {
        payload.tenant_code = schoolCode;
        payload.subdomain = schoolCode;
      }

      const response = await api.post("/auth/login", payload);
      const {
        token_pair,
        user_id,
        tenant_id,
        roles: loginRoles,
        memberships: preAuthMemberships,
        requires_tenant_selection,
      } = response.data;

      if (!token_pair?.access_token) {
        if (requires_tenant_selection && Array.isArray(preAuthMemberships) && preAuthMemberships.length > 0) {
          setRequiresPreAuthSelection(true);
          setSchools(preAuthMemberships);
          setStage("pick-school");
          return;
        }
        throw new Error("Sign-in response did not include a session token.");
      }

      setRequiresPreAuthSelection(false);
      setAuth(
        token_pair.access_token,
        token_pair.refresh_token,
        user_id,
        tenant_id,
        loginRoles,
      );

      const roleList: string[] = Array.isArray(loginRoles) ? loginRoles : [loginRoles];
      setStage("pick-school");
      try {
        const memResp = await api.get("/me/memberships");
        const memData = memResp.data;
        const all: Membership[] = Array.isArray(memData)
          ? memData
          : (memData?.memberships ?? []);
        // On a school address, only that school is visible. The API already
        // filters; this keeps the screen safe if an older API is deployed.
        const list = hostedSchool
          ? all.filter((m) => (m.subdomain || "").trim().toLowerCase() === hostedSchool)
          : all;
        setSchools(list);
        if (list.length === 1) {
          await handleSelect(list[0].tenant_id);
          return;
        }
        if (list.length === 0) {
          if (hostedSchool) {
            try {
              await api.post("/auth/logout");
            } catch {
              /* ignore */
            }
            clearAuth();
            setStage("login");
            setError(
              "This account is not a member of this school. Sign in at your school's own address.",
            );
            return;
          }
          routeByRole(roleList);
          return;
        }
      } catch {
        setSchools([]);
        setError(
          t("errors.network_error", {
            defaultValue: "Could not load your schools. Try again.",
          }),
        );
      }
    } catch (err: any) {
      const data = err.response?.data;
      // School accounts belong on their own school address. Follow the redirect
      // when there is one school; otherwise list the schools it can use.
      if (data?.code === "USE_SCHOOL_ADDRESS") {
        if (data.redirect_url) {
          window.location.assign(data.redirect_url);
          return;
        }
        setSchoolLinks(Array.isArray(data.schools) ? data.schools : []);
      }
      const message =
        data?.message || t("errors.network_error");
      setError(message);
      toast(message, { type: "error", title: t("error") });
    } finally {
      setLoading(false);
    }
  };

  const handleSelect = async (tenantId: string) => {
    setSwitching(tenantId);
    try {
      if (requiresPreAuthSelection) {
        const chosen = schools.find((s) => s.tenant_id === tenantId);
        const code = chosen?.subdomain || tenantId;
        const { data } = await api.post("/auth/login", {
          identifier: username.trim() || tenantCode.trim(),
          password,
          tenant_code: code,
          subdomain: code,
        });
        const pair = data?.token_pair;
        if (!pair?.access_token) throw new Error("missing token pair");
        setRequiresPreAuthSelection(false);
        setAuth(
          pair.access_token,
          pair.refresh_token,
          data.user_id,
          data.tenant_id,
          data.roles ?? [],
        );
        const roleList: string[] = Array.isArray(data.roles)
          ? data.roles
          : [data.roles];
        routeByRole(roleList);
        return;
      }
      const { data } = await api.post("/auth/tenant/switch", {
        tenant_id: tenantId,
      });
      const pair = data?.token_pair;
      if (!pair?.access_token) throw new Error("missing token pair");
      setAuth(
        pair.access_token,
        pair.refresh_token,
        data.user_id,
        data.tenant_id,
        data.roles ?? [],
      );
      const roleList: string[] = Array.isArray(data.roles)
        ? data.roles
        : [data.roles];
      routeByRole(roleList);
    } catch (err: any) {
      toast(
        err?.response?.data?.message || t("errors.network_error"),
        { type: "error", title: t("error") },
      );
    } finally {
      setSwitching(null);
    }
  };

  if (stage === "pick-school") {
    if (error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
          <div className="w-full max-w-md p-6 bg-white dark:bg-slate-800 rounded-xl shadow-card border border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <h2 className="text-heading text-brand-800 mb-4">
              {t("tenant_id")}
            </h2>
            <div role="alert" className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-300 text-sm">
              {error}
            </div>
            <button
              type="button"
              onClick={() => {
                setError("");
                setStage("login");
              }}
              className="btn-secondary mt-4 w-full"
            >
              {t("common.btn_back", { defaultValue: "Back to Sign In" })}
            </button>
          </div>
        </div>
      );
    }
    if (schools.length === 0) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
          <div className="w-full max-w-md p-6 bg-white dark:bg-slate-800 rounded-xl shadow-card border border-slate-200 dark:border-slate-700 dark:border-slate-600 text-center space-y-4">
            <h2 className="text-heading">No school workspace assigned</h2>
            <p className="text-body">
              Your account signed in successfully, but no active school membership was returned.
            </p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => setStage("login")}
                className="btn-secondary"
              >
                Back to Sign In
              </button>
              <button
                type="button"
                onClick={() => routeByRole(roles)}
                className="btn-primary"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
        <div className="w-full max-w-md p-6 bg-white dark:bg-slate-800 rounded-xl shadow-card border border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <h2 className="text-heading text-brand-800 mb-1">
            {t("auth.select_school", { defaultValue: "Choose your school" })}
          </h2>
          <p className="text-body mb-5">
            Select the workspace you want to open for this session.
          </p>
          <div className="space-y-3">
            {schools.map((school, idx) => (
              <RoleCard
                key={school.tenant_id}
                schoolName={school.school_name}
                subdomain={school.subdomain}
                county={school.county}
                schoolType={school.school_type}
                role={school.role}
                status={school.status}
                learnerCount={school.learner_count}
                activeTermLabel={school.active_term?.term_label || null}
                activeTermWindow={formatTermDates(school.active_term)}
                shortcutHint={idx < 9 ? `${idx + 1}` : undefined}
                disabled={switching !== null}
                onClick={() => handleSelect(school.tenant_id)}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-900">
      <header className="flex items-center justify-between px-6 py-4">
        <span className="font-display text-lg font-bold text-brand-800">Termly</span>
        <button
          type="button"
          onClick={toggleLang}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-400 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
          aria-label="Switch language"
        >
          {lang === "en" ? "EN / SW" : "SW / EN"}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 pb-12">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-6 sm:p-8 shadow-card space-y-6">
          <div>
            <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-brand-800/10 text-brand-800">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1 className="text-display text-2xl">{t("auth.welcome")}</h1>
            <p className="text-body mt-1">{t("auth.welcome_subtitle")}</p>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-300 text-sm">
              <p>{error}</p>
              {schoolLinks.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {schoolLinks.map((school) => (
                    <li key={school.subdomain}>
                      {school.url ? (
                        <a className="font-medium underline" href={school.url}>
                          {school.school_name || school.subdomain}
                        </a>
                      ) : (
                        <span>{school.school_name || school.subdomain}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="label" htmlFor="username">
                {t("username", { defaultValue: "Email, Username, or Phone" })}
              </label>
              <input
                id="username"
                type="text"
                className="input-field"
                placeholder={t("auth.username_placeholder", {
                  defaultValue: "e.g. bursar@school.ac.ke or 0712345678",
                })}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="label mb-0" htmlFor="password">
                  {t("password")}
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 rounded"
                >
                  {t("forgot_password")}
                </Link>
              </div>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  className="input-field pr-11"
                  placeholder={t("auth.password_placeholder")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? t("auth.hide_password") : t("auth.show_password")}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div>
              {!hostedSchool && (
                <button
                  type="button"
                  onClick={() => setShowSchoolCode((v) => !v)}
                  aria-expanded={showSchoolCode}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 rounded"
                >
                  {showSchoolCode ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {tenantCode ? `School code: ${tenantCode}` : "Sign in to a specific school code (optional)"}
                </button>
              )}

              {showSchoolCode && (
                <div className="mt-2">
                  <label className="label" htmlFor="tenant-id">
                    {t("tenant_id", { defaultValue: "School Code" })}
                  </label>
                  <input
                    id="tenant-id"
                    type="text"
                    className="input-field"
                    placeholder={t("auth.school_code_placeholder", {
                      defaultValue: "e.g. demo-school",
                    })}
                    value={tenantCode}
                    onChange={(e) => setTenantCode(e.target.value)}
                    readOnly={hostedSchool !== ""}
                    autoComplete="organization"
                  />
                  {hostedSchool && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      This school address only signs in to this school.
                    </p>
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary w-full py-2.5"
              disabled={loading}
            >
              {loading ? t("loading") : t("auth.login_button")}
            </button>
          </form>

          <div className="border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 pt-4 space-y-2 text-center text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            <div>
              <Link to="/auth/otp" className="font-medium text-brand-800 hover:underline">
                {t("auth.otp_link")}
              </Link>
            </div>
            <div>
              {t("auth.no_account")}{" "}
              <Link to="/parent/activate" className="font-medium text-brand-800 hover:underline">
                {t("auth.contact_admin")}
              </Link>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

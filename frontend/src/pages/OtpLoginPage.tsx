import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { getActiveTenantSubdomain } from "../utils/tenantResolver";

type Step = "phone" | "code";

interface Membership {
  tenant_id: string;
  school_name: string;
  subdomain: string;
  role: string;
}

/**
 * Phone sign-in with an SMS one-time code:
 *  - POST /auth/otp/request stores and sends a 6-digit challenge,
 *  - POST /auth/otp/verify with purpose "login" returns a real session
 *    (token_pair, user_id, tenant_id, roles) exactly like password login.
 *
 * A number used at several schools gets the same school picker contract as
 * password login, so the optional school code is offered on the first step.
 */
export default function OtpLoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setAuth } = useAuthStore();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [hostedSchool] = useState(() => getActiveTenantSubdomain());
  const [tenantCode, setTenantCode] = useState(hostedSchool);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [cooldown, setCooldown] = useState(0);

  // The backend allows one request per phone per 60 seconds (OTP_RATE_LIMITED).
  // The resend button waits out the same window instead of earning a 429.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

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

  const describeError = (err: any, fallbackKey: string) => {
    const data = err?.response?.data;
    switch (data?.code) {
      case "OTP_INVALID":
        return t("errors.invalid_otp");
      case "OTP_EXPIRED":
        return t("errors.otp_expired");
      default:
        return data?.message || t(fallbackKey);
    }
  };

  const handleRequest = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError("");
    setNotice("");
    const target = phone.trim();
    if (!target) {
      setError(t("auth.otp_phone_required"));
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post("/auth/otp/request", {
        phone: target,
        purpose: "login",
      });
      setCode("");
      setStep("code");
      setNotice(data?.message || t("auth.otp_subtitle"));
      setCooldown(60);
    } catch (err: any) {
      setError(describeError(err, "errors.server_error"));
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    const target = phone.trim();
    const entered = code.trim();
    if (entered.length !== 6) {
      setError(t("auth.otp_code_required"));
      return;
    }
    setLoading(true);
    try {
      const payload: Record<string, string> = {
        phone: target,
        code: entered,
        purpose: "login",
      };
      if (tenantCode.trim()) payload.tenant_code = tenantCode.trim();
      const { data } = await api.post("/auth/otp/verify", payload);

      if (data?.requires_tenant_selection) {
        const schools = (data.memberships ?? [])
          .map((m: Membership) => m.school_name)
          .filter(Boolean)
          .join(", ");
        setError(t("auth.otp_multi_school", { schools }));
        setCode("");
        setStep("phone");
        return;
      }

      const pair = data?.token_pair;
      if (!pair?.access_token) {
        setError(t("errors.server_error"));
        return;
      }
      setAuth(
        pair.access_token,
        pair.refresh_token,
        data.user_id,
        data.tenant_id,
        data.roles ?? [],
      );
      routeByRole(Array.isArray(data.roles) ? data.roles : [data.roles]);
    } catch (err: any) {
      const data = err?.response?.data;
      if (data?.code === "USE_SCHOOL_ADDRESS" && data?.redirect_url) {
        window.location.assign(data.redirect_url);
        return;
      }
      setError(describeError(err, "errors.network_error"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-slate-900 p-4">
      <div className="w-full max-w-md p-6 space-y-6 bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-200 dark:border-slate-700">
        <div className="text-center">
          <h1 className="font-display text-2xl font-bold text-brand-800">{t("auth.otp_title")}</h1>
          <p className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 text-sm mt-1">{t("auth.otp_subtitle")}</p>
        </div>

        {error && (
          <div
            className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-100 text-red-700 dark:text-red-300 text-sm"
            role="alert"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            className="p-3 rounded-xl bg-green-50 dark:bg-green-950/40 border border-green-100 text-green-700 text-sm"
            role="status"
          >
            {notice}
          </div>
        )}

        {step === "phone" ? (
          <form onSubmit={handleRequest} className="space-y-4" noValidate>
            <div>
              <label className="label" htmlFor="otp-phone">
                {t("phone")}
              </label>
              <input
                id="otp-phone"
                type="tel"
                inputMode="tel"
                className="input-field"
                placeholder={t("auth.phone_placeholder")}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                required
              />
            </div>

            <div>
              <label className="label" htmlFor="otp-tenant">
                {t("tenant_id", { defaultValue: "School Code (Optional)" })}
              </label>
              <input
                id="otp-tenant"
                type="text"
                className="input-field"
                placeholder={t("auth.school_code_placeholder")}
                value={tenantCode}
                onChange={(e) => setTenantCode(e.target.value)}
                readOnly={hostedSchool !== ""}
                autoComplete="organization"
              />
              <p className="text-xs text-gray-500 dark:text-slate-400 mt-1">
                {hostedSchool
                  ? "This school address only signs in to this school."
                  : t("auth.otp_school_code_hint")}
              </p>
            </div>

            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? t("loading") : t("send_code")}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerify} className="space-y-4" noValidate>
            <div>
              <label className="label" htmlFor="otp-code">
                {t("verification_code")}
              </label>
              <input
                id="otp-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                className="input-field font-mono tracking-[0.4em] text-center text-lg"
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                autoComplete="one-time-code"
                required
                autoFocus
              />
              <p className="text-xs text-gray-500 dark:text-slate-400 mt-1">{phone.trim()}</p>
            </div>

            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? t("loading") : t("verify")}
            </button>

            <div className="flex items-center justify-between text-sm">
              <button
                type="button"
                onClick={() => {
                  setStep("phone");
                  setCode("");
                  setError("");
                  setNotice("");
                }}
                className="text-gray-600 dark:text-slate-300 hover:underline"
              >
                {t("auth.otp_wrong_phone")}
              </button>
              <button
                type="button"
                onClick={() => handleRequest()}
                disabled={loading || cooldown > 0}
                className="font-medium text-brand-800 hover:underline disabled:text-slate-500 dark:text-slate-400 disabled:no-underline"
              >
                {cooldown > 0
                  ? `${t("auth.otp_resend")} (${cooldown}s)`
                  : t("auth.otp_resend")}
              </button>
            </div>
          </form>
        )}

        <div className="text-center text-sm">
          <Link to="/login" className="font-medium text-brand-800 hover:underline">
            {t("auth.otp_use_password")}
          </Link>
        </div>
      </div>
    </div>
  );
}

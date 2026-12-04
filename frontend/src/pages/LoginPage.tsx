import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { useToast } from "../components/toast/ToastProvider";

export default function LoginPage() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setAuth } = useAuthStore();
  const { toast } = useToast();
  const [showPassword, setShowPassword] = useState(false);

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
    try {
      // Backend contract: identifier (staff name / phone / email) + password.
      // No tenant_code — one school per user; the backend auto-selects the
      // single membership (backend/internal/auth/handler.go:187-189).
      const response = await api.post("/auth/login", {
        identifier: identifier.trim(),
        password,
      });
      const { token_pair, user_id, tenant_id, roles } = response.data;
      setAuth(
        token_pair.access_token,
        token_pair.refresh_token,
        user_id,
        tenant_id,
        roles,
      );
      const roleList: string[] = Array.isArray(roles) ? roles : [roles];
      routeByRole(roleList);
    } catch (err: any) {
      const message =
        err.response?.data?.message || t("errors.network_error");
      setError(message);
      toast(message, { type: "error", title: t("error") });
    } finally {
      setLoading(false);
    }
  };

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
        <div className="w-full max-w-md p-6 bg-white rounded-2xl shadow-sm border border-gray-200">
          <h2 className="text-xl font-bold text-kenyan-red mb-6">
            {t("auth.sign_in")}
          </h2>
          <div className="p-4 rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm">
            {error}
          </div>
          <button
            onClick={() => setError("")}
            className="mt-4 w-full text-sm text-kenyan-red hover:underline"
          >
            {t("common.btn_back", { defaultValue: "Try again" })}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="w-full max-w-md p-6 space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-kenyan-red">
            {t("auth.welcome")}
          </h1>
          <p className="text-gray-600">{t("auth.welcome_subtitle")}</p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm text-center">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label" htmlFor="identifier">
              {t("auth.staff_name", { defaultValue: "Staff Name / Phone" })}
            </label>
            <input
              id="identifier"
              type="text"
              className="input-field"
              placeholder={t("auth.staff_name_placeholder", {
                defaultValue: "e.g. John Otieno or 0712345678",
              })}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              required
            />
          </div>

          <div>
            <label className="label" htmlFor="password">
              {t("password")}
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                className="input-field pr-12"
                placeholder={t("auth.password_placeholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-kenyan-red transition"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? t("auth.hide_password") : t("auth.show_password")}
              >
                {showPassword ? t("auth.hide_password") : t("auth.show_password")}
              </button>
            </div>
          </div>

          <div className="text-right">
            <Link to="/forgot-password" className="text-sm text-kenyan-red hover:underline">
              {t("forgot_password")}
            </Link>
          </div>

          <button
            type="submit"
            className="btn-primary w-full"
            disabled={loading}
          >
            {loading ? t("loading") : t("auth.login_button")}
          </button>
        </form>

        <div className="text-center text-sm">
          <Link to="/auth/otp" className="text-kenyan-red hover:underline">
            {t("auth.otp_link")}
          </Link>
        </div>

        <div className="text-center text-sm text-gray-600">
          {t("auth.no_account")} <Link to="/platform/tenants" className="text-kenyan-red hover:underline">{t("auth.contact_platform_admin")}</Link>
        </div>
      </div>
    </div>
  );
}

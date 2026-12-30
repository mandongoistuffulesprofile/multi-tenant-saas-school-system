import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, LogOut, QrCode } from "lucide-react";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { useToast } from "../components/toast/ToastProvider";

export default function KioskPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { clearAuth } = useAuthStore();
  const { toast } = useToast();
  const [passcode, setPasscode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState("");

  const handleScan = async () => {
    setScanning(true);
    setError("");
    try {
      const { data } = await api.post("/gate/scan", { passcode });
      if (data?.verified) {
        setVerified(true);
        toast(t("gate.access_granted", { defaultValue: "Access granted" }), {
          type: "success",
        });
        return;
      }
      setError(t("gate.access_denied", { defaultValue: "Access denied" }));
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          t("gate.scan_failed", { defaultValue: "Scan failed" }),
      );
    } finally {
      setScanning(false);
    }
  };

  const handleLogout = () => {
    clearAuth();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col bg-brand-900 text-white">
      <header className="border-b border-brand-700/60 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="font-display font-bold text-base tracking-tight text-white">
            Termly
          </span>
          <span className="text-slate-400 dark:text-slate-400" aria-hidden="true">·</span>
          <span className="font-mono font-medium text-xs tracking-wide text-status-live">
            Gate Terminal
          </span>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 text-xs font-medium border border-brand-600 text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 px-3 py-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg p-8 border border-brand-700 bg-brand-800/80 rounded-xl shadow-2xl">
          <div className="flex items-center gap-3.5 mb-8">
            <div className="p-2.5 rounded-lg bg-status-live/15 text-status-live border border-status-live/30">
              <QrCode className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                {t("gate.title", { defaultValue: "Gate Access" })}
              </h1>
              <p className="text-sm text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                {t("gate.subtitle", {
                  defaultValue: "Clerk-operated badge scanner terminal",
                })}
              </p>
            </div>
          </div>

          {verified ? (
            <div className="text-center py-8">
              <div className="w-16 h-16 rounded-full bg-status-live/15 border border-status-live/40 text-status-live flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
              </div>
              <h2 className="font-display text-xl font-semibold text-status-live mb-2">
                {t("gate.access_granted", { defaultValue: "Access granted" })}
              </h2>
              <p className="text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 text-sm">
                {t("gate.welcome_verified", {
                  defaultValue: "Badge verified. Proceed to entry.",
                })}
              </p>
              <button
                type="button"
                onClick={() => {
                  setVerified(false);
                  setPasscode("");
                }}
                className="mt-6 text-xs font-medium border border-brand-600 text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 px-4 py-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live transition-colors"
              >
                {t("gate.scan_another", { defaultValue: "Scan another badge" })}
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="gate-passcode"
                    className="block text-xs font-semibold text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-2"
                  >
                    {t("gate.terminal_passcode", {
                      defaultValue: "Terminal Passcode",
                    })}
                  </label>
                  <input
                    id="gate-passcode"
                    type="password"
                    className="w-full bg-brand-900 border border-brand-600 text-white px-4 py-3 rounded-lg focus-visible:border-status-live focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live/40 transition-colors"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter badge or terminal code"
                    autoComplete="off"
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={handleScan}
                    disabled={scanning}
                    className="flex-1 bg-status-live text-brand-900 font-semibold py-3 rounded-lg hover:bg-emerald-300 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white transition-colors"
                  >
                    {scanning
                      ? t("gate.scanning", { defaultValue: "Scanning…" })
                      : t("gate.verify", { defaultValue: "Verify" })}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-500/15 border border-red-400/40 text-red-200 text-sm text-center"
                >
                  {error}
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <footer className="border-t border-brand-700/60 px-6 py-4 text-center">
        <span className="text-xs text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 font-mono">
          {t("gate.high_contrast", { defaultValue: "High-contrast gate scanner mode" })}
        </span>
      </footer>
    </div>
  );
}

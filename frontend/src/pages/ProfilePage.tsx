import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { warnIfPendingOnLogout } from "../lib/sync";
import { purgeOfflineTenantData } from "../lib/offline";
import { onInstallPromptReady, requestInstall } from "../lib/installPrompt";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import { useToast } from "../components/toast/ToastProvider";

interface CatalogQuestion {
  id: number;
  label: string;
}

export default function ProfilePage() {
  const { i18n, t } = useTranslation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [locale, setLocale] = useState(
    () => localStorage.getItem("app_lang") || localStorage.getItem("locale") || i18n.language || "en",
  );
  const [loading, setLoading] = useState(false);
  const [installReady, setInstallReady] = useState(false);
  const { tenantId, roles, userId, clearAuth } = useAuthStore();
  const [schoolName, setSchoolName] = useState<string>("");

  const [catalog, setCatalog] = useState<CatalogQuestion[]>([]);
  const [configured, setConfigured] = useState(false);
  const [selected, setSelected] = useState<number[]>([0, 0, 0]);
  const [answers, setAnswers] = useState<string[]>(["", "", ""]);
  const [currentPassword, setCurrentPassword] = useState("");
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryError, setRecoveryError] = useState("");

  useEffect(() => {
    let alive = true;
    api
      .get("/school")
      .then((r) => {
        if (alive && r.data) {
          setSchoolName(r.data.school_name || r.data.name || "");
        }
      })
      .catch(() => {});
    api
      .get("/auth/recovery/questions")
      .then((r) => {
        if (alive) setCatalog(Array.isArray(r.data?.questions) ? r.data.questions : []);
      })
      .catch(() => {});
    api
      .get("/me/security-questions")
      .then((r) => {
        if (!alive) return;
        setConfigured(Boolean(r.data?.configured));
        const ids: number[] = Array.isArray(r.data?.questions)
          ? r.data.questions.map((q: CatalogQuestion) => q.id)
          : [];
        setSelected([ids[0] ?? 0, ids[1] ?? 0, ids[2] ?? 0]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.patch("/me", { locale });
      localStorage.setItem("app_lang", locale);
      localStorage.setItem("locale", locale);
      await i18n.changeLanguage(locale);
      toast(
        locale === "sw"
          ? "Lugha ya mfumo imebadilishwa kuwa Kiswahili."
          : "Display language saved as English across your sessions.",
        {
          title: "Preferences saved",
          type: "success",
        },
      );
    } catch (err: any) {
      toast(err?.response?.data?.message || "Could not save your language preference.", {
        title: "Save failed",
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverySave = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryMessage("");
    setRecoveryError("");
    if (selected.some((id) => !id) || new Set(selected).size !== 3) {
      setRecoveryError("Choose three different security questions.");
      return;
    }
    if (answers.some((answer) => answer.trim().length < 2)) {
      setRecoveryError("Answer all three questions (at least 2 characters each).");
      return;
    }
    if (!currentPassword) {
      setRecoveryError("Enter your current password to save recovery questions.");
      return;
    }
    setRecoveryLoading(true);
    try {
      await api.put("/me/security-questions", {
        current_password: currentPassword,
        answers: selected.map((questionId, index) => ({
          question_id: questionId,
          answer: answers[index],
        })),
      });
      setConfigured(true);
      setCurrentPassword("");
      setAnswers(["", "", ""]);
      setRecoveryMessage(
        "Recovery questions saved. You can now reset your password without waiting for SMS or email.",
      );
      toast("Your account recovery questions are active.", {
        title: "Recovery configured",
        type: "success",
      });
    } catch (err: any) {
      const status = err.response?.status;
      const serverMsg = err.response?.data?.message;
      setRecoveryError(
        serverMsg ||
          (status
            ? `Could not save recovery questions (HTTP ${status}).`
            : "Could not save recovery questions — no response from the server. Check your connection and try again."),
      );
    } finally {
      setRecoveryLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onInstallPromptReady((event) => setInstallReady(Boolean(event)));
    return unsubscribe;
  }, []);

  const handleInstall = async () => {
    const accepted = await requestInstall();
    toast(accepted ? "Termly installed." : "Use your browser menu to install, or Share then Add to Home Screen on iPhone or iPad.", {
      type: accepted ? "success" : "info",
    });
  };

  const handleRemoveOffline = async () => {
    if (!window.confirm("Remove all offline changes and saved records from this device? Unsaved queued changes will be lost.")) return;
    await purgeOfflineTenantData(tenantId);
    toast("Offline data removed from this device", { type: "success" });
  };

  const handleLogout = async () => {
    if (!(await warnIfPendingOnLogout())) return;
    setLoading(true);
    try {
      await api.post("/auth/logout");
    } catch {
      // Ignore logout errors; still clear local session.
    } finally {
      clearAuth();
      setLoading(false);
      navigate("/login");
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-display">My Profile &amp; Security</h1>
        <p className="text-body">
          Manage your display language, active school access, and self-service password recovery questions.
        </p>
      </div>

      <div className="card p-6 space-y-6">
        <form onSubmit={handleSave} className="space-y-5">
          <FormField
            label={t("language")}
            helper="Applies immediately across navigation, menus, and parent/teacher screens."
          >
            <select
              className="input-field"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
            >
              <option value="en">English</option>
              <option value="sw">Kiswahili</option>
            </select>
          </FormField>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 space-y-2 text-sm">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Active Workspace
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">School</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {schoolName || (tenantId ? `Workspace ${tenantId.slice(0, 8)}…` : "Platform Console")}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Assigned Roles</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{roles.join(", ") || "—"}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Account ID</span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{userId || "—"}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={handleLogout}>
              Sign Out
            </Button>
            <Button type="submit" variant="primary" loading={loading}>
              Save Preferences
            </Button>
          </div>
        </form>
      </div>

            <div className="card p-6 space-y-4" data-section="install">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Install app</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">
            Install Termly on this device to open it from your home screen and keep working offline.
          </p>
        </div>
        {installReady ? (
          <Button type="button" variant="secondary" onClick={() => void handleInstall()}>
            Install Termly
          </Button>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Open the browser menu and choose &quot;Install app&quot; or &quot;Add to Home screen&quot;. On iPhone or iPad, tap Share, then Add to Home Screen.
          </p>
        )}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Offline data on this device</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Shared computer? Remove queued changes and saved records after you finish work on this device.
          </p>
          <Button type="button" variant="secondary" onClick={() => void handleRemoveOffline()}>
            Remove offline data from this device
          </Button>
        </div>
      </div>

      <div className="card p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">Account Recovery Questions</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">
              Answer three memorable questions so you can reset a forgotten password even when SMS is delayed.
            </p>
          </div>
          <Badge variant={configured ? "success" : "warning"}>
            {configured ? "Configured" : "Not Set Up"}
          </Badge>
        </div>

        <form onSubmit={handleRecoverySave} className="space-y-4" noValidate>
          {[0, 1, 2].map((index) => (
            <div key={index} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                className="input-field"
                aria-label={`Security question ${index + 1}`}
                value={selected[index]}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  setSelected((prev) => prev.map((id, i) => (i === index ? value : id)));
                }}
                required
              >
                <option value={0}>Choose question {index + 1}…</option>
                {catalog
                  .filter((q) => q.id === selected[index] || !selected.includes(q.id))
                  .map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.label}
                    </option>
                  ))}
              </select>
              <Input
                placeholder="Your answer"
                aria-label={`Answer ${index + 1}`}
                value={answers[index]}
                onChange={(e) =>
                  setAnswers((prev) => prev.map((a, i) => (i === index ? e.target.value : a)))
                }
                autoComplete="off"
                required
              />
            </div>
          ))}

          <FormField
            label="Current Password"
            required
            helper="Required so someone using a borrowed tablet cannot overwrite your recovery questions."
          >
            <Input
              id="recovery-current-password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </FormField>

          {recoveryError && (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {recoveryError}
            </p>
          )}
          {recoveryMessage && (
            <p className="text-sm text-emerald-700 dark:text-emerald-300" role="status">
              {recoveryMessage}
            </p>
          )}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={recoveryLoading}>
              Save Recovery Questions
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

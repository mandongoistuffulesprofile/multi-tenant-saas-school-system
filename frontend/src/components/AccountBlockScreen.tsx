import React from "react";
import { useTranslation } from "react-i18next";
import { useAccountStatus } from "../lib/accountStatus";
import { useAuthStore } from "../lib/authStore";
import Button from "./atoms/Button";

/**
 * Full-screen stop for a suspended school or an ended subscription. It sits
 * above the router, so it also covers the login page: a suspended user who
 * signs in sees the reason, not a dashboard of failed loads.
 */
export default function AccountBlockScreen() {
  const block = useAccountStatus((state) => state.block);
  const clearBlock = useAccountStatus((state) => state.clearBlock);
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const { t } = useTranslation();
  const [leaving, setLeaving] = React.useState(false);

  if (!block) return null;

  const signOut = async () => {
    setLeaving(true);
    try {
      const { api } = await import("../lib/api");
      await api.post("/auth/logout");
    } catch {
      /* the session may already be gone; leave anyway */
    }
    clearAuth();
    clearBlock();
    setLeaving(false);
    window.location.assign("/login");
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-brand-950 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="account-block-title"
      aria-describedby="account-block-message"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-xl">
        <p className="text-caption font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t("account_block.notice", { defaultValue: "Account notice" })}
        </p>
        <h1 id="account-block-title" className="mt-2 text-display font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
          {t(block.titleKey, { defaultValue: block.title })}
        </h1>
        <p id="account-block-message" className="mt-3 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          {t(block.messageKey, { defaultValue: block.message })}
        </p>
        <p className="mt-4 text-caption text-slate-500 dark:text-slate-400">
          {t("account_block.reference_code", { defaultValue: "Reference code:" })}{" "}
          <span className="font-mono">{block.code}</span>
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={() => window.location.reload()}>
            {t("account_block.try_again", { defaultValue: "Try again" })}
          </Button>
          <Button variant="secondary" onClick={signOut} loading={leaving}>
            {t("account_block.sign_out", { defaultValue: "Sign out" })}
          </Button>
        </div>
      </div>
    </div>
  );
}

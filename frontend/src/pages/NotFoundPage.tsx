import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Compass, Home, LifeBuoy, LogIn } from "lucide-react";
import { useAuthStore } from "../lib/authStore";
import { siteContact } from "../lib/siteContact";

/**
 * Unknown routes show a deliberate recovery screen instead of redirecting to
 * the login page. Signed-in users get their workspace link; visitors get the
 * landing page, sign-in and the public legal links.
 */
export default function NotFoundPage() {
  const { t } = useTranslation();
  const userId = useAuthStore((state) => state.userId);

  return (
    <div
      data-page="not-found"
      className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center px-4 py-12 text-center"
    >
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
        <Compass className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="text-xs font-medium text-muted-text tabular-nums">Error 404</p>
      <h1 className="mt-1.5 text-display">{t("notfound.title")}</h1>
      <p className="mt-2 text-body">{t("notfound.body")}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        {userId ? (
          <Link to="/dashboard" className="btn-primary">
            <Home className="h-4 w-4" aria-hidden="true" />
            {t("notfound.dashboard")}
          </Link>
        ) : (
          <Link to="/" className="btn-primary">
            <Home className="h-4 w-4" aria-hidden="true" />
            Back to Termly
          </Link>
        )}
        <Link to="/login" className="btn-secondary">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          Sign in
        </Link>
        <a href={`mailto:${siteContact.email}`} className="btn-secondary">
          <LifeBuoy className="h-4 w-4" aria-hidden="true" />
          {t("notfound.help")}
        </a>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-text">
        <Link to="/privacy" className="underline underline-offset-2 hover:text-brand-900">
          Privacy Notice
        </Link>
        <Link to="/terms" className="underline underline-offset-2 hover:text-brand-900">
          Terms
        </Link>
        <Link to="/data-protection" className="underline underline-offset-2 hover:text-brand-900">
          Data protection
        </Link>
      </div>
    </div>
  );
}

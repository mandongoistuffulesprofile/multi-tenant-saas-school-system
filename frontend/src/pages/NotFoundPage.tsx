import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Compass, LayoutDashboard, LifeBuoy } from "lucide-react";

/**
 * Unknown routes used to redirect to /dashboard, which hid broken deep links
 * and made PWA shortcuts appear to work when they pointed at nothing. Show a
 * deliberate recovery screen instead.
 */
export default function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div
      data-page="not-found"
      className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-4 text-center"
    >
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600">
        <Compass className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="text-xs font-medium text-slate-500 tabular-nums">Error 404</p>
      <h1 className="mt-1.5 text-display">{t("notfound.title")}</h1>
      <p className="mt-2 text-body">{t("notfound.body")}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Link to="/dashboard" className="btn-primary">
          <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
          {t("notfound.dashboard")}
        </Link>
        <Link to="/learners" className="btn-secondary">
          {t("notfound.learners")}
        </Link>
        <Link to="/profile" className="btn-secondary">
          <LifeBuoy className="h-4 w-4" aria-hidden="true" />
          {t("notfound.help")}
        </Link>
      </div>
    </div>
  );
}

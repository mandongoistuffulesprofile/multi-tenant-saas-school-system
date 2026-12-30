import React, { ReactNode, Suspense, lazy, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { warnIfPendingOnLogout } from "../../lib/sync";
import { useAuthStore } from "../../lib/authStore";
import {
  Users,
  Plus,
  BookOpen,
  ShieldCheck,
  Layout,
  Theater,
  CreditCard,
  Zap,
  Gauge,
  Menu,
  X,
  LogOut,
  Search,
  Download,
  Database,
} from "lucide-react";
import TopBar from "../organisms/TopBar";
import SkipLink from "../atoms/SkipLink";

const PlatformQuickJump = lazy(() => import("./PlatformQuickJump"));

interface Tab {
  path: string;
  labelKey: string;
  icon: React.ElementType;
}

interface NavGroup {
  heading: string;
  items: Tab[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Overview",
    items: [
      { path: "/platform/desk", labelKey: "saas.desk", icon: Gauge },
      { path: "/platform/operations", labelKey: "saas.operations", icon: Layout },
    ],
  },
  {
    heading: "Schools",
    items: [
      { path: "/platform/tenants", labelKey: "saas.tenants", icon: Users },
      { path: "/platform/onboard", labelKey: "saas.onboard", icon: Plus },
    ],
  },
  {
    heading: "Billing & Curriculum",
    items: [
      { path: "/platform/subscriptions", labelKey: "saas.subscriptions", icon: CreditCard },
      { path: "/platform/curriculum", labelKey: "saas.curriculum", icon: BookOpen },
      { path: "/platform/reference-data", labelKey: "saas.reference_data", icon: Database },
    ],
  },
  {
    heading: "System & Security",
    items: [
      { path: "/platform/integrations", labelKey: "saas.integrations", icon: Zap },
      { path: "/platform/impersonate", labelKey: "saas.impersonate", icon: Theater },
      { path: "/platform/audit", labelKey: "saas.audit", icon: ShieldCheck },
      { path: "/platform/exports", labelKey: "saas.exports", icon: Download },
    ],
  },
];

interface SaaSLayoutProps {
  children?: ReactNode;
}

export default function SaaSLayout({ children }: SaaSLayoutProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const [pendingHelp, setPendingHelp] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem("app_lang") || i18n.language || "en";
    } catch {
      return "en";
    }
  });

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const response = await api.get("/platform/password-assistance");
        if (alive) setPendingHelp(Number(response.data?.pending) || 0);
      } catch {
        // Best effort; the Operations page still loads the queue.
      }
    };
    load();
    const timer = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
      if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setPaletteOpen(false);
  }, [location.pathname]);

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

  const handleLogout = async () => {
    if (!(await warnIfPendingOnLogout())) return;
    try {
      await api.post("/auth/logout");
    } catch {
      /* ignore */
    }
    clearAuth();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col">
      {/* Keyboard users land here first, so they can jump the console nav. */}
      <SkipLink />
      <TopBar
        left={
          <>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={menuOpen}
              aria-controls="platform-nav"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
            >
              <Menu aria-hidden="true" className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2.5">
              <span className="font-display font-semibold tracking-tight text-brand-800 text-lg whitespace-nowrap">
                Termly
              </span>
              <span className="hidden sm:inline-block h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
              <span className="hidden sm:inline-block text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Platform
              </span>
            </div>
          </>
        }
        center={
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden sm:inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
          >
            <Search className="h-3.5 w-3.5 text-slate-400 dark:text-slate-400" aria-hidden="true" />
            <span>Quick jump…</span>
            <kbd className="rounded bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 dark:border-slate-600">
              ⌘K
            </kbd>
          </button>
        }
        right={
          <div className="flex items-center gap-2 pl-3 border-l border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <button
              type="button"
              onClick={toggleLang}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
              aria-label="Switch language"
            >
              {lang === "en" ? "EN / SW" : "SW / EN"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("sign_out", { defaultValue: "Sign Out" })}</span>
            </button>
          </div>
        }
      />

      {paletteOpen && (
        <Suspense fallback={null}>
          <PlatformQuickJump
            items={NAV_GROUPS.flatMap((g) => g.items)}
            onClose={() => setPaletteOpen(false)}
          />
        </Suspense>
      )}

      <div className="flex flex-1">
        {menuOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-950 dark:bg-slate-950/50 lg:hidden"
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
          />
        )}
        <aside
          id="platform-nav"
          className={`${menuOpen ? "flex" : "hidden"} fixed inset-y-0 left-0 z-50 w-64 flex-col border-r border-brand-900/40 bg-brand-800 text-slate-100 dark:text-slate-50 lg:static lg:z-auto lg:flex`}
        >
          <div className="flex items-center justify-between border-b border-white dark:border-slate-800/10 px-4 py-3 lg:hidden">
            <span className="font-display text-sm font-semibold text-white">Platform Console</span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close navigation"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <nav aria-label="Console sections" className="px-3 py-4 space-y-5 overflow-y-auto flex-1">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="space-y-0.5">
                <p className="px-3 pb-1 text-xs font-medium text-slate-400 dark:text-slate-400">
                  {group.heading}
                </p>
                {group.items.map((tab) => (
                  <NavLink
                    key={tab.path}
                    to={tab.path}
                    className={({ isActive }) =>
                      `nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                        isActive
                          ? "bg-white dark:bg-slate-800/10 text-white font-medium"
                          : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                      }`
                    }
                  >
                    <tab.icon aria-hidden="true" className="w-4 h-4 shrink-0 stroke-[1.75]" />
                    <span className="truncate">{t(tab.labelKey)}</span>
                    {tab.path === "/platform/operations" && pendingHelp > 0 && (
                      <span
                        className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded bg-warning px-1.5 text-xs font-semibold text-white tabular-nums"
                        aria-label={`${pendingHelp} password help requests pending`}
                      >
                        {pendingHelp}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="px-4 py-3 border-t border-white dark:border-slate-800/10">
            <p className="text-xs text-slate-400 dark:text-slate-400">Termly Operations</p>
          </div>
        </aside>
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 p-5 md:p-6 lg:p-8 focus:outline-none">
          <div className="mx-auto max-w-[1400px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

import React, { ReactNode, useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BarChart3,
  Clock,
  CreditCard,
  Home,
  LogOut,
  Megaphone,
  Menu,
  Receipt,
  Signature,
  UserRound,
  X,
} from "lucide-react";
import { api } from "../../lib/api";
import { warnIfPendingOnLogout } from "../../lib/sync";
import { useAuthStore } from "../../lib/authStore";
import TabBar, { type Tab } from "../organisms/TabBar";
import TopBar from "../organisms/TopBar";
import SkipLink from "../atoms/SkipLink";
import { useFocusTrap } from "../../lib/useFocusTrap";

// Cap bottom TabBar at 5 primary parent destinations per mobile UX standards.
const PRIMARY_TABS: Tab[] = [
  { path: "/parent", labelKey: "parent.home", defaultLabel: "Home", icon: Home },
  { path: "/parent/progress", labelKey: "parent.progress", defaultLabel: "Progress", icon: BarChart3 },
  { path: "/parent/fees", labelKey: "parent.fees_pay", defaultLabel: "Fees", icon: CreditCard },
  { path: "/parent/receipts", labelKey: "parent.receipts", defaultLabel: "Receipts", icon: Receipt },
  { path: "/parent/child", labelKey: "parent.child", defaultLabel: "Child", icon: UserRound },
];

const ALL_PARENT_LINKS = [
  { path: "/parent", labelKey: "parent.home", defaultLabel: "Home", icon: Home, exact: true },
  { path: "/parent/progress", labelKey: "parent.progress", defaultLabel: "Academic Progress", icon: BarChart3 },
  { path: "/parent/fees", labelKey: "parent.fees_pay", defaultLabel: "Fees & M-Pesa Pay", icon: CreditCard },
  { path: "/parent/receipts", labelKey: "parent.receipts", defaultLabel: "Payment Receipts", icon: Receipt },
  { path: "/parent/attendance", labelKey: "parent.attendance", defaultLabel: "Attendance Log", icon: Clock },
  { path: "/parent/notices", labelKey: "parent.notices", defaultLabel: "School Notices", icon: Megaphone },
  { path: "/parent/consents", labelKey: "parent.consents", defaultLabel: "Data Consents", icon: Signature },
  { path: "/parent/child", labelKey: "parent.child", defaultLabel: "Child Profile", icon: UserRound },
];

interface ParentLayoutProps {
  children?: ReactNode;
}

export default function ParentLayout({ children }: ParentLayoutProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  useFocusTrap(menuOpen, drawerRef, () => setMenuOpen(false), menuButtonRef);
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
      {/* Keyboard users land here first, so they can jump the menu and tab bar. */}
      <SkipLink />
      <TopBar
        left={
          <>
            <button
              ref={menuButtonRef}
              type="button"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
              aria-label={menuOpen ? "Close parent menu" : "Open parent menu"}
              aria-expanded={menuOpen}
              aria-controls="parent-drawer"
              onClick={() => setMenuOpen((v) => !v)}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="font-display font-bold text-brand-800 text-lg whitespace-nowrap">
              Termly
            </span>
          </>
        }
        right={
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:border-slate-400 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
              aria-label="Switch language"
            >
              {lang === "en" ? "EN / SW" : "SW / EN"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
              aria-label={t("sign_out", { defaultValue: "Sign Out" })}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("sign_out", { defaultValue: "Sign Out" })}</span>
            </button>
          </div>
        }
      />

      {/* While the drawer is modal, the page behind it must not be tabbed to or
          read by a screen reader. The top bar stays live so the menu button can
          close it again. */}
      <div
        {...(menuOpen ? { inert: true } : {})}
        aria-hidden={menuOpen || undefined}
        className="flex flex-1 flex-col"
      >
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-y-auto pb-24 focus:outline-none">
          {children}
        </main>

        <TabBar tabs={PRIMARY_TABS} currentPath={location.pathname} prefixMatch={true} />
      </div>

      {menuOpen && (
        <>
          <div
            className="fixed inset-0 z-50 bg-slate-950 dark:bg-slate-950/50 backdrop-blur-sm"
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
          />
          <aside
            ref={drawerRef}
            id="parent-drawer"
            style={{ backgroundColor: "var(--school-primary)" }}
            role="dialog"
            aria-modal="true"
            aria-label="Parent portal navigation"
            tabIndex={-1}
            className="fixed inset-y-0 left-0 z-[60] flex w-72 flex-col border-r border-brand-900/40 bg-brand-800 text-slate-100 dark:text-slate-50 shadow-xl focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-white dark:border-slate-800/10 px-4 py-3.5">
              <span className="font-display text-base font-bold text-white">Termly · Family</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close parent menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {ALL_PARENT_LINKS.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  end={item.exact}
                  className={({ isActive }) =>
                    `nav-item flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                      isActive
                        ? "bg-white dark:bg-slate-800/10 text-white shadow-sm"
                        : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                    }`
                  }
                >
                  <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {t(item.labelKey, { defaultValue: item.defaultLabel })}
                  </span>
                </NavLink>
              ))}
            </nav>

            <div className="border-t border-white dark:border-slate-800/10 p-3">
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                {t("sign_out", { defaultValue: "Sign Out" })}
              </button>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
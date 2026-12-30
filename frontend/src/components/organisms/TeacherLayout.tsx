import React, { ReactNode, useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ClipboardList,
  Clock,
  Camera,
  GraduationCap,
  LogOut,
  Menu,
  MessageSquareQuote,
  RefreshCw,
  TrendingUp,
  User,
  X,
} from "lucide-react";
import { api } from "../../lib/api";
import { warnIfPendingOnLogout } from "../../lib/sync";
import { useAuthStore } from "../../lib/authStore";
import TabBar, { type Tab } from "../organisms/TabBar";
import TenantSwitcher from "../molecules/TenantSwitcher";
import TopBar from "../organisms/TopBar";
import SkipLink from "../atoms/SkipLink";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface RoleTab extends Tab {
  roles: string[];
}

const TABS: RoleTab[] = [
  { path: "/teacher/classes", labelKey: "teacher.my_classes", defaultLabel: "Classes", icon: GraduationCap, roles: ["TEACHER", "SCHOOL_ADMIN", "ADMIN", "HEAD", "DEPUTY"] },
  { path: "/teacher/grading", labelKey: "teacher.grading", defaultLabel: "Grading", icon: ClipboardList, roles: ["TEACHER", "SCHOOL_ADMIN", "ADMIN", "HEAD", "DEPUTY"] },
  { path: "/teacher/attendance", labelKey: "teacher.attendance", defaultLabel: "Roll Call", icon: Clock, roles: ["TEACHER", "SCHOOL_ADMIN", "ADMIN", "HEAD", "DEPUTY"] },
  { path: "/teacher/sync", labelKey: "teacher.sync_centre", defaultLabel: "Sync", icon: RefreshCw, roles: ["TEACHER", "SCHOOL_ADMIN", "ADMIN", "HEAD", "DEPUTY"] },
  { path: "/teacher/profile", labelKey: "teacher.profile", defaultLabel: "Profile", icon: User, roles: ["TEACHER", "SCHOOL_ADMIN", "ADMIN", "HEAD", "DEPUTY"] },
];

const DRAWER_LINKS = [
  { path: "/teacher/classes", label: "My Classes", icon: GraduationCap },
  { path: "/teacher/grading", label: "CBC Grading Grid", icon: ClipboardList },
  { path: "/teacher/attendance", label: "Attendance Register", icon: Clock },
  { path: "/teacher/progress", label: "Class Progress", icon: TrendingUp },
  { path: "/teacher/evidence", label: "Learning Evidence", icon: Camera },
  { path: "/teacher/remarks", label: "Term Remarks", icon: MessageSquareQuote },
  { path: "/teacher/sync", label: "Offline Sync Centre", icon: RefreshCw },
  { path: "/teacher/profile", label: "My Profile & Recovery", icon: User },
];

interface TeacherLayoutProps {
  children?: ReactNode;
}

export default function TeacherLayout({ children }: TeacherLayoutProps) {
  const { t, i18n } = useTranslation();
  const { roles, tenantId, clearAuth } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();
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

  const visibleTabs = TABS.filter((tab) => tab.roles.some((r) => roles.includes(r)));
  const activeTab = visibleTabs.find((tab) => location.pathname === tab.path);
  const activeDrawer = DRAWER_LINKS.find((item) => location.pathname === item.path);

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

  const title = activeTab
    ? t(activeTab.labelKey, { defaultValue: activeTab.defaultLabel })
    : activeDrawer?.label ?? "Termly";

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
              aria-label={menuOpen ? "Close teacher menu" : "Open teacher menu"}
              aria-expanded={menuOpen}
              aria-controls="teacher-drawer"
              onClick={() => setMenuOpen((m) => !m)}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="font-display font-bold text-brand-800 text-base sm:text-lg truncate">
              {title}
            </span>
          </>
        }
        right={
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:block">
              <TenantSwitcher compact />
            </div>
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
        <main
          id="main-content"
          tabIndex={-1}
          key={tenantId || "default"}
          className="flex-1 overflow-y-auto pb-24 focus:outline-none"
        >
          {children}
        </main>

        <TabBar
          tabs={visibleTabs}
          currentPath={location.pathname}
          onNavigate={() => setMenuOpen(false)}
        />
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
            id="teacher-drawer"
            style={{ backgroundColor: "var(--school-primary)" }}
            role="dialog"
            aria-modal="true"
            aria-label="Teacher workspace navigation"
            tabIndex={-1}
            className="fixed inset-y-0 left-0 z-[60] flex w-72 flex-col border-r border-brand-900/40 bg-brand-800 text-slate-100 dark:text-slate-50 shadow-xl focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-white dark:border-slate-800/10 px-4 py-3.5">
              <span className="font-display text-base font-bold text-white">Termly</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close teacher menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {DRAWER_LINKS.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    `nav-item flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                      isActive
                        ? "bg-white dark:bg-slate-800/10 text-white shadow-sm"
                        : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                    }`
                  }
                >
                  <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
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
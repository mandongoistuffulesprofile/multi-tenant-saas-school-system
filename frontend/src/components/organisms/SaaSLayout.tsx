import React, { ReactNode, useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import Badge from "../atoms/Badge";
import { BarChart3, Users, Plus, BookOpen, Shield, ShieldCheck, Layout, Theater, CreditCard, Zap, Gauge, Menu, X } from "lucide-react";
import TopBar from "../organisms/TopBar";

interface Tab {
  path: string;
  labelKey: string;
  icon: React.ElementType;
}

const TABS: Tab[] = [
  { path: "/platform/desk", labelKey: "saas.desk", icon: Gauge },
  { path: "/platform/operations", labelKey: "saas.operations", icon: Layout },
  { path: "/platform/tenants", labelKey: "saas.tenants", icon: Users },
  { path: "/platform/onboard", labelKey: "saas.onboard", icon: Plus },
  { path: "/platform/curriculum", labelKey: "saas.curriculum", icon: BookOpen },
  { path: "/platform/subscriptions", labelKey: "saas.subscriptions", icon: CreditCard },
  { path: "/platform/integrations", labelKey: "saas.integrations", icon: Zap },
  { path: "/platform/impersonate", labelKey: "saas.impersonate", icon: Theater },
  { path: "/platform/audit", labelKey: "saas.audit", icon: ShieldCheck },
] as const;

interface SaaSLayoutProps {
  children?: ReactNode;
}

export default function SaaSLayout({ children }: SaaSLayoutProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const activeTab = TABS.find((tab) => location.pathname === tab.path || location.pathname.startsWith(tab.path + "/")) || TABS[0];
  const [pendingHelp, setPendingHelp] = useState(0);
  // Below md the sidebar does not exist, so the console needs its own drawer:
  // without it a platform admin on a phone has no way to reach any tab.
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  /* Notification: password-help queue count, visible from every console tab. */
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

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <TopBar
        left={
          <>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={menuOpen}
              aria-controls="platform-nav"
              className="md:hidden rounded-lg p-2 text-gray-600 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
            >
              <Menu aria-hidden="true" className="h-5 w-5" />
            </button>
            <span className="font-display font-bold text-brand-800 text-lg">SkulApp Console</span>
            <span className="hidden sm:inline text-xs font-medium text-gray-400 uppercase tracking-wider">saas root</span>
          </>
        }
        right={
          <div className="flex items-center gap-2 pl-4 border-l border-gray-200">
            <Badge variant="default" className="text-xs">{t("online", { defaultValue: "Online" })}</Badge>
            <button
              onClick={async () => {
                try { await api.post("/auth/logout"); } catch {}
                localStorage.clear();
                window.location.href = "/login";
              }}
              className="ml-3 text-xs font-medium text-gray-500 hover:text-brand-800 transition motion-reduce:transition-none"
            >
              {t("sign_out", { defaultValue: "Sign Out" })}
            </button>
          </div>
        }
      />

      <div className="flex flex-1">
        {/* Mobile: the same nine destinations as a disclosure drawer. */}
        {menuOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/40 md:hidden"
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
          />
        )}
        <aside
          id="platform-nav"
          className={`${menuOpen ? "flex" : "hidden"} fixed inset-y-0 left-0 z-50 w-64 flex-col border-r border-gray-200 bg-white md:static md:z-auto md:flex`}
        >
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 md:hidden">
            <span className="text-sm font-semibold text-slate-700">Console</span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close navigation"
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <nav aria-label="Console sections" className="px-4 py-6 space-y-1">
            {TABS.map((tab) => {
              const active = location.pathname === tab.path || location.pathname.startsWith(tab.path + "/");
              return (
                  <NavLink
                  key={tab.path}
                  to={tab.path}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition motion-reduce:transition-none ${
                      isActive
                        ? "bg-brand-800/10 text-brand-800 font-medium"
                        : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                    }`
                  }
                >
                  <tab.icon aria-hidden="true" className="w-5 h-5 stroke-[1.5]" />
                  {t(tab.labelKey)}
                  {tab.path === "/platform/operations" && pendingHelp > 0 && (
                    <span
                      className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white"
                      aria-label={`${pendingHelp} password help requests pending`}
                    >
                      {pendingHelp}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </aside>
        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}

import React, { ReactNode, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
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
} from "lucide-react";
import TopBar from "../organisms/TopBar";
import SkipLink from "../atoms/SkipLink";
import { isPlatformInternalTenant } from "../../lib/platform";
import type { Tenant } from "../../lib/types";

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
    ],
  },
  {
    heading: "System & Security",
    items: [
      { path: "/platform/integrations", labelKey: "saas.integrations", icon: Zap },
      { path: "/platform/impersonate", labelKey: "saas.impersonate", icon: Theater },
      { path: "/platform/audit", labelKey: "saas.audit", icon: ShieldCheck },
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
  const [paletteQuery, setPaletteQuery] = useState("");
  const [schools, setSchools] = useState<Tenant[]>([]);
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
    if (!paletteOpen || schools.length > 0) return;
    let alive = true;
    api
      .get<Tenant[]>("/platform/tenants")
      .then((res) => {
        if (!alive) return;
        const list = Array.isArray(res.data) ? res.data : [];
        setSchools(list.filter((item) => !isPlatformInternalTenant(item)));
      })
      .catch(() => {
        /* page shortcuts still work */
      });
    return () => {
      alive = false;
    };
  }, [paletteOpen, schools.length]);

  useEffect(() => {
    setPaletteOpen(false);
    setPaletteQuery("");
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
    try {
      await api.post("/auth/logout");
    } catch {
      /* ignore */
    }
    clearAuth();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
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
              className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
            >
              <Menu aria-hidden="true" className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2.5">
              <span className="font-display font-semibold tracking-tight text-brand-800 text-lg whitespace-nowrap">
                Termly
              </span>
              <span className="hidden sm:inline-block h-4 w-px bg-slate-200" aria-hidden="true" />
              <span className="hidden sm:inline-block text-xs font-medium text-slate-500 whitespace-nowrap">
                Platform
              </span>
            </div>
          </>
        }
        center={
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden sm:inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 hover:bg-white hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
          >
            <Search className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Quick jump…</span>
            <kbd className="rounded bg-white px-1.5 py-0.5 font-mono text-xs text-slate-500 border border-slate-200">
              ⌘K
            </kbd>
          </button>
        }
        right={
          <div className="flex items-center gap-2 pl-3 border-l border-slate-200">
            <button
              type="button"
              onClick={toggleLang}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
              aria-label="Switch language"
            >
              {lang === "en" ? "EN / SW" : "SW / EN"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("sign_out", { defaultValue: "Sign Out" })}</span>
            </button>
          </div>
        }
      />

      {paletteOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-xs flex items-start justify-center pt-24 px-4"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Platform quick jump"
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-slate-200 px-4">
              <Search className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
              <input
                autoFocus
                type="search"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Jump to a console page or school…"
                className="w-full py-3 text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const q = paletteQuery.trim().toLowerCase();
                    const allNav = NAV_GROUPS.flatMap((g) => g.items);
                    const navMatch = allNav.find((item) =>
                      t(item.labelKey).toLowerCase().includes(q) || item.path.toLowerCase().includes(q),
                    );
                    const schoolMatch = schools.find((s) =>
                      String(s.school_name || "").toLowerCase().includes(q) ||
                      String(s.subdomain || "").toLowerCase().includes(q),
                    );
                    const dest = schoolMatch && q
                      ? `/platform/tenants/${schoolMatch.tenant_id}`
                      : navMatch?.path;
                    if (dest) {
                      setPaletteOpen(false);
                      setPaletteQuery("");
                      navigate(dest);
                    }
                  }
                }}
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-sm">
              {(() => {
                const q = paletteQuery.trim().toLowerCase();
                const navHits = NAV_GROUPS.flatMap((g) => g.items).filter(
                  (item) =>
                    !q ||
                    t(item.labelKey).toLowerCase().includes(q) ||
                    item.path.toLowerCase().includes(q),
                );
                const schoolHits = q
                  ? schools.filter(
                      (s) =>
                        String(s.school_name || "").toLowerCase().includes(q) ||
                        String(s.subdomain || "").toLowerCase().includes(q) ||
                        String(s.county || "").toLowerCase().includes(q),
                    )
                  : schools.slice(0, 4);

                if (navHits.length === 0 && schoolHits.length === 0) {
                  return <p className="px-4 py-6 text-center text-xs text-slate-500">No matches</p>;
                }

                return (
                  <>
                    {schoolHits.slice(0, 5).map((school) => (
                      <div
                        key={school.tenant_id}
                        className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPaletteOpen(false);
                            setPaletteQuery("");
                            navigate(`/platform/tenants/${school.tenant_id}`);
                          }}
                          className="text-left min-w-0 flex-1"
                        >
                          <span className="font-medium text-slate-900 block truncate">
                            {school.school_name}
                          </span>
                          <span className="text-xs font-mono text-slate-500 truncate block">
                            {school.subdomain || school.county || "School"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaletteOpen(false);
                            setPaletteQuery("");
                            navigate(`/platform/tenants/${school.tenant_id}/setup`);
                          }}
                          className="text-xs font-medium text-brand-800 hover:underline shrink-0"
                        >
                          Setup
                        </button>
                      </div>
                    ))}
                    {navHits.map((item) => (
                      <button
                        key={item.path}
                        type="button"
                        onClick={() => {
                          setPaletteOpen(false);
                          setPaletteQuery("");
                          navigate(item.path);
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center justify-between gap-3"
                      >
                        <span className="flex items-center gap-2.5 text-slate-900 font-medium">
                          <item.icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                          {t(item.labelKey)}
                        </span>
                        <span className="text-xs font-mono text-slate-400">{item.path}</span>
                      </button>
                    ))}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-1">
        {menuOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-950/50 md:hidden"
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
          />
        )}
        <aside
          id="platform-nav"
          className={`${menuOpen ? "flex" : "hidden"} fixed inset-y-0 left-0 z-50 w-64 flex-col border-r border-brand-900/40 bg-brand-800 text-slate-100 md:static md:z-auto md:flex`}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 md:hidden">
            <span className="font-display text-sm font-semibold text-white">Platform Console</span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close navigation"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <nav aria-label="Console sections" className="px-3 py-4 space-y-5 overflow-y-auto flex-1">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="space-y-0.5">
                <p className="px-3 pb-1 text-xs font-medium text-slate-400">
                  {group.heading}
                </p>
                {group.items.map((tab) => (
                  <NavLink
                    key={tab.path}
                    to={tab.path}
                    className={({ isActive }) =>
                      `nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                        isActive
                          ? "bg-white/10 text-white font-medium"
                          : "text-slate-200 hover:bg-white/10 hover:text-white"
                      }`
                    }
                  >
                    <tab.icon aria-hidden="true" className="w-4 h-4 shrink-0 stroke-[1.75]" />
                    <span className="truncate">{t(tab.labelKey)}</span>
                    {tab.path === "/platform/operations" && pendingHelp > 0 && (
                      <span
                        className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded bg-amber-600 px-1.5 text-xs font-semibold text-white tabular-nums"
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
          <div className="px-4 py-3 border-t border-white/10">
            <p className="text-xs text-slate-400">Termly Operations</p>
          </div>
        </aside>
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 p-5 md:p-6 lg:p-8 focus:outline-none">
          <div className="mx-auto max-w-[1400px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

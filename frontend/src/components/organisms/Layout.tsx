import React, { ReactNode, useState, useEffect } from "react";
import { NavLink, useLocation, Outlet, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../lib/authStore";
import { api } from "../../lib/api";
import Button from "../atoms/Button";
import Badge from "../atoms/Badge";
import {
  Layout as LayoutIcon,
  School,
  PlugZap,
  Calendar,
  Users,
  GraduationCap,
  FileText,
  Receipt,
  CreditCard,
  Smartphone,
  ArrowLeftRight,
  Scale,
  Landmark,
  Layers,
  UserCheck,
  Shield,
  BookOpen,
  ClipboardList,
  BarChart3,
  Mail,
  ShieldCheck,
  Clock,
  Settings,
  Settings2,
  User2,
  User,
  Home,
  Megaphone,
  Signature,
  RefreshCw,
  Building2,
  UserRoundCog,
} from "lucide-react";
import {
  SCHOOL_ADMIN_ROLES,
  FINANCE_ROLES,
  ADMIN_ROLES,
  ACADEMIC_ROLES,
  formatRoles,
} from "../../lib/roles";
import TopBar from "../organisms/TopBar";
import Breadcrumb, { useBreadcrumbs } from "../organisms/Breadcrumb";
import ImpersonationBanner from "./ImpersonationBanner";

interface LayoutProps {
  children?: ReactNode;
}

// Grouped IA: same-context pages live in one section to prevent sidebar clutter.
type SideItem = { path: string; label: string };

const SECTION_GROUPS: { id: string; label: string; items: SideItem[] }[] = [
  {
    id: "people",
    label: "nav_people",
    items: [
      { path: "/learners", label: "learners" },
      { path: "/grades-streams", label: "grades_streams" },
      { path: "/teaching-allocation", label: "teaching_allocation" },
      { path: "/staff", label: "staff" },
      { path: "/imports/learners", label: "admissions_import" },
    ],
  },
  {
    id: "finance",
    label: "nav_finance",
    items: [
      { path: "/finance/money-in", label: "money_in" },
      { path: "/finance/invoices", label: "invoices" },
      { path: "/finance/payments", label: "payments" },
      { path: "/finance/mpesa", label: "mpesa_ledger" },
      { path: "/finance/stk", label: "M-PESA request" },
      { path: "/finance/fee-categories", label: "fee_categories" },
      { path: "/finance/fee-structures", label: "fee_structures" },
      { path: "/finance/reconciliation", label: "reconciliation" },
    ],
  },
  {
    // These three were fully built but had no entry point anywhere in the UI, so
    // a bursar could not refund, correct or print a statement at all.
    id: "finance_records",
    label: "Statements & corrections",
    items: [
      { path: "/finance/statement", label: "Learner statement" },
      { path: "/finance/refunds", label: "Refunds" },
      { path: "/finance/adjustments", label: "Adjustments" },
    ],
  },
  {
    id: "academics",
    label: "nav_academics",
    items: [
      { path: "/calendar", label: "calendar" },
      { path: "/curriculum", label: "curriculum" },
      { path: "/assessment", label: "assessment" },
      { path: "/reports", label: "reports" },
      { path: "/attendance", label: "attendance" },
    ],
  },
  {
    id: "outreach",
    label: "nav_outreach_compliance",
    items: [
      { path: "/comms", label: "comms" },
      // The five data-protection registers live one click inside the
      // Compliance hub, so a head teacher's menu is not a list of paperwork.
      { path: "/compliance", label: "compliance" },
      { path: "/knec", label: "knec" },
    ],
  },
  {
    id: "system",
    label: "nav_system",
    items: [
      { path: "/school", label: "school" },
      { path: "/integrations", label: "integrations" },
      { path: "/gate/admin", label: "gate_admin" },
      { path: "/gate", label: "gate_terminal" },
    ],
  },
];

const TOP_ITEM: SideItem = { path: "/dashboard", label: "dashboard" };
const BOTTOM_ITEM: SideItem = { path: "/profile", label: "profile" };

const ALL_ITEM_ROLES: Record<string, readonly string[]> = {
  "/dashboard": [...ADMIN_ROLES, "TEACHER", "PARENT", "GUARDIAN"],
  "/profile": ["SCHOOL_ADMIN", "TEACHER", "PARENT", "GUARDIAN"],
  // The route guard is ACADEMIC_ROLES, which includes BURSAR; a bursar needs the
  // directory to find an admission number before recording money.
  "/learners": [...ADMIN_ROLES, "TEACHER", "BURSAR"],
  "/grades-streams": SCHOOL_ADMIN_ROLES,
  "/teaching-allocation": SCHOOL_ADMIN_ROLES,
  "/staff": ADMIN_ROLES,
  "/finance/invoices": FINANCE_ROLES,
  "/finance/payments": FINANCE_ROLES,
  "/finance/money-in": FINANCE_ROLES,
  "/finance/mpesa": FINANCE_ROLES,
  "/finance/fee-categories": FINANCE_ROLES,
  "/finance/fee-structures": FINANCE_ROLES,
  "/finance/reconciliation": FINANCE_ROLES,
  "/finance/stk": FINANCE_ROLES,
  "/finance/statement": FINANCE_ROLES,
  "/finance/refunds": FINANCE_ROLES,
  "/finance/adjustments": FINANCE_ROLES,
  // Calendar is an admin surface (the route guard is ADMIN_ROLES); listing
  // TEACHER here showed a link that immediately redirected to /dashboard.
  "/calendar": ADMIN_ROLES,
  "/curriculum": [...ACADEMIC_ROLES, "TEACHER"],
  "/assessment": [...ACADEMIC_ROLES, "TEACHER"],
  "/reports": [...ACADEMIC_ROLES, "TEACHER"],
  "/attendance": [...ADMIN_ROLES, "TEACHER"],
  "/comms": ADMIN_ROLES,
  "/compliance": SCHOOL_ADMIN_ROLES,
  "/compliance/breach-register": SCHOOL_ADMIN_ROLES,
  "/compliance/consent-notices": SCHOOL_ADMIN_ROLES,
  "/compliance/dsr-requests": SCHOOL_ADMIN_ROLES,
  "/compliance/retention-policies": SCHOOL_ADMIN_ROLES,
  "/compliance/dpia": SCHOOL_ADMIN_ROLES,
  "/knec": SCHOOL_ADMIN_ROLES,
  "/school": SCHOOL_ADMIN_ROLES,
  "/integrations": SCHOOL_ADMIN_ROLES,
  "/gate/admin": SCHOOL_ADMIN_ROLES,
  "/gate": ACADEMIC_ROLES,
  "/imports/learners": SCHOOL_ADMIN_ROLES,
};

function sectionForPath(path: string): string | null {
  return SECTION_GROUPS.find((g) => g.items.some((i) => i.path === path))?.id ?? null;
}

const LABEL_KEYS = new Set([
  "learners", "grades_streams", "teaching_allocation", "staff", "invoices", "payments",
  "money_in", "fee_categories", "fee_structures", "mpesa_ledger", "reconciliation",
  "calendar", "curriculum", "assessment", "reports", "attendance", "comms", "compliance",
  "breach_register", "consent_notices", "dsr_requests", "retention_policies", "dpia",
  "knec", "school", "integrations", "gate_admin", "gate_terminal", "dashboard", "profile",
  "admissions_import",
]);

function isKey(label: string) {
  return LABEL_KEYS.has(label.trim());
}

const SECTION_LABELS: Record<string, string> = {
  people: "People",
  finance: "Finance",
  finance_records: "Statements & corrections",
  academics: "Academics",
  outreach: "Outreach & Compliance",
  system: "System",
};

const SECTION_LABELS_SW: Record<string, string> = {
  people: "Watu",
  finance: "Fedha",
  academics: "Elimu na Masomo",
  outreach: "Ushirikiano na Ufuatiliaji",
  system: "Mfumo",
};

/* Command-K palette state (native, no dependency) */
interface PaletteState { open: boolean; query: string }

const NAV_PAGES: { keys: string; path: string }[] = [
  { keys: "dashboard overview kpi", path: "/dashboard" },
  { keys: "learners learners directory students", path: "/learners" },
  { keys: "grades streams placement", path: "/grades-streams" },
  { keys: "teaching allocation subjects teachers", path: "/teaching-allocation" },
  { keys: "staff faculty", path: "/staff" },
  { keys: "invoices billing invoicing", path: "/finance/invoices" },
  { keys: "payments settlements receiving cash", path: "/finance/payments" },
  { keys: "money in receipts collections matched unmatched", path: "/finance/money-in" },
  { keys: "mpesa mobile money receipts suspense reconcile", path: "/finance/mpesa" },
  { keys: "fee categories classification", path: "/finance/fee-categories" },
  { keys: "fee structures matrix", path: "/finance/fee-structures" },
  { keys: "reconciliation matching", path: "/finance/reconciliation" },
  // Rare setup screens: no sidebar entry, but reachable by name in Command-K
  // instead of being unreachable altogether.
  { keys: "credits prepayments overpayment standing credit", path: "/finance/credits" },
  { keys: "receipt sequences numbering books", path: "/finance/receipt-sequences" },
  { keys: "holding tank suspense unmatched receipts", path: "/finance/holding-tank" },
  { keys: "calendar terms year", path: "/calendar" },
  { keys: "curriculum cbc areas", path: "/curriculum" },
  { keys: "assessment exams events", path: "/assessment" },
  { keys: "reports report cards", path: "/reports" },
  { keys: "attendance register", path: "/attendance" },
  { keys: "comms messages broadcast communications", path: "/comms" },
  { keys: "compliance odpc gdpr audit trail", path: "/compliance" },
  { keys: "breach register incident log", path: "/compliance/breach-register" },
  { keys: "consent notices privacy gdpr", path: "/compliance/consent-notices" },
  { keys: "dsr requests data subject access", path: "/compliance/dsr-requests" },
  { keys: "retention policies data lifecycle", path: "/compliance/retention-policies" },
  { keys: "dpia impact assessment privacy", path: "/compliance/dpia" },
  { keys: "knec ministry submissions", path: "/knec" },
  { keys: "gate terminal kiosk scanning badges rfid", path: "/gate" },
  { keys: "gate admin devices tags policy pairing rfid", path: "/gate/admin" },
  { keys: "school profile settings", path: "/school" },
  { keys: "integrations daraja webhooks api", path: "/integrations" },
  { keys: "imports admissions learners csv bulk", path: "/imports/learners" },
];


export default function Layout({ children }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const { roles, tenantId, clearAuth } = useAuthStore();
  // On phones the navigation is an overlay, so it starts closed. Desktop keeps
  // the persistent sidebar; crossing the breakpoint resets it either way.
  const [collapsed, setCollapsed] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );
  const location = useLocation();
  const [lang, setLang] = useState(() => { try { return localStorage.getItem("app_lang") || "en"; } catch { return "en"; } });
  const [palette, setPalette] = useState<PaletteState>({ open: false, query: "" });
  const [badges, setBadges] = useState<Record<string, number | string | null>>({});

  const [showRecoveryHint, setShowRecoveryHint] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setCollapsed(!mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Navigating from the mobile drawer should reveal the page, not leave the
  // overlay covering it.
  useEffect(() => {
    if (window.innerWidth < 1024) setCollapsed(true);
    setPalette((p) => (p.open ? { ...p, open: false } : p));
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // The drawer is the only way to navigate on a phone, so Escape must close it
  // and the page behind it must not scroll while it is open.
  useEffect(() => {
    const isDrawerOpen = !collapsed && window.innerWidth < 1024;
    if (!isDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCollapsed(true);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [collapsed]);

  /* EN/SW toggle: persists and switches every translated surface. */
  const toggleLang = () => {
    const next = lang === "en" ? "sw" : "en";
    setLang(next);
    try { localStorage.setItem("app_lang", next); } catch { /* private mode */ }
    i18n.changeLanguage(next);
  };

  /* Command-K: parametric search. receipt:CODE jumps straight into a
   * forensic webhook; learner:<adm|name> opens the directory filtered;
   * bare text matches page names. */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => ({ ...p, open: !p.open }));
      }
      if (e.key === "Escape") setPalette((p) => ({ ...p, open: false }));
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  /* Live sidebar badges: one light fetch, best-effort, admin-finance only. */
  useEffect(() => {
    const numericRoles = ["ADMIN", "SCHOOL_ADMIN", "HEAD", "DEPUTY"];
    if (!roles.some((r) => numericRoles.includes(r))) return;
    let alive = true;
    (async () => {
      const safe = async (p: string): Promise<any> => { try { return (await api.get(p)).data; } catch { return null; } };
      const [learners, invoices] = await Promise.all([
        safe("/learners"), safe("/finance/invoices"),
      ]);
      if (!alive) return;
      setBadges({
        "/learners": Array.isArray(learners) ? learners.length : null,
        "/finance/invoices": Array.isArray(invoices) ? invoices.length : null,
      });
    })();
    return () => { alive = false; };
  }, [roles]);

  const isSaasAdmin = roles.includes("SAAS_ADMIN");
  const navigate = useNavigate();
  const navTo = (p: string) => navigate(p);

  /* Trigger: nudge users who have no recovery questions to set them up, so a
   * forgotten password never has to wait for platform support. Dismissible for
   * the session; fetched once per layout mount. */
  useEffect(() => {
    try {
      if (sessionStorage.getItem("recovery_hint_dismissed") === "1") return;
    } catch { /* private mode */ }
    let alive = true;
    api.get("/me/security-questions")
      .then((r) => {
        if (alive && r.data && r.data.configured === false) setShowRecoveryHint(true);
      })
      .catch(() => { /* offline or unauthenticated; skip the hint */ });
    return () => { alive = false; };
  }, []);

  const dismissRecoveryHint = () => {
    setShowRecoveryHint(false);
    try { sessionStorage.setItem("recovery_hint_dismissed", "1"); } catch { /* private mode */ }
  };

  const utilityItems: SideItem[] = [
    ...(roles.includes("PARENT") || roles.includes("GUARDIAN") ? [{ path: "/parent", label: "Parent Portal" }] : []),
  ];

  const allowed = (path: string) => (ALL_ITEM_ROLES[path] || []).some((r) => roles.includes(r));

  const canSeeItem = (item: SideItem) => allowed(item.path);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
    const cur = sectionForPath(location.pathname);
    return cur ? { [cur]: true } : { people: true };
  });
  useEffect(() => {
    const cur = sectionForPath(location.pathname);
    if (cur) setOpenSections((o) => (o[cur] ? o : { ...o, [cur]: true }));
  }, [location.pathname]);

  const handleLogout = () => {
    clearAuth();
    window.location.href = "/login";
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Command-K parametric palette */}
      {palette.open && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-start justify-center pt-24" onClick={() => setPalette({ open: false, query: "" })}>
          <div className="w-full max-w-xl enterprise-card overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              value={palette.query}
              onChange={(e) => setPalette((p) => ({ ...p, query: e.target.value }))}
              placeholder="Search… receipt:QHK8921JK · learner:ADM-103 · or page name"
              className="w-full px-4 py-3 text-sm outline-none border-b border-slate-200 font-mono"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const q = palette.query.trim();
                  const lr = q.match(/^learner:\s*(\S+)/i);
                  let dest = NAV_PAGES.find((n) => n.keys.toLowerCase().includes(q.toLowerCase()) || n.keys.split(" ").some((k) => k.startsWith(q.toLowerCase())))?.path;
                  if (lr) dest = `/learners`;
                  if (dest) { setPalette({ open: false, query: "" }); navTo(dest); }
                }
              }}
            />
            <div className="max-h-72 overflow-y-auto text-sm">
              {(() => {
                const q = palette.query.trim().toLowerCase();
                const hits = NAV_PAGES.filter((n) => !q || n.keys.includes(q) || q.startsWith("/") && n.path.startsWith(q));
                if (q.startsWith("receipt:")) return <div className="px-4 py-3 text-xs text-gray-500">Press Enter to open the forensic view for <b className="font-mono">{palette.query.split(":")[1]}</b></div>;
                if (q.startsWith("learner:")) return <div className="px-4 py-3 text-xs text-gray-500">Press Enter to open the Learner Directory</div>;
                if (!hits.length) return <div className="px-4 py-3 text-xs text-gray-500">No matches</div>;
                return hits.slice(0, 8).map((n) => (
                  <button
                    key={n.path}
                    onClick={() => { setPalette({ open: false, query: "" }); navTo(n.path); }}
                    className="w-full text-left px-4 py-2.5 hover:bg-slate-50 border-b border-slate-50 flex justify-between"
                  >
                    <span className="font-medium">{t(n.keys.split(" ")[0]) !== n.keys.split(" ")[0] ? t(n.keys.split(" ")[0]) : n.keys.split(" ")[0].replace(/\b\w/g, (c) => c.toUpperCase())}</span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      <TopBar
        banner={<ImpersonationBanner />}
        left={
          <>
            <button
              type="button"
              className="lg:hidden p-2 rounded-lg text-gray-600 hover:bg-gray-100"
              aria-label={collapsed ? "Open navigation" : "Close navigation"}
              aria-expanded={!collapsed}
              aria-controls="primary-navigation"
              onClick={() => setCollapsed((c) => !c)}
            >
              ≡
            </button>
            <span className="font-display font-semibold tracking-tight text-brand-800 text-lg">Shule Yetu</span>
          </>
        }
        center={
            <span className="text-sm text-gray-600">
              {t("tenant_id")}:
              <span className="font-medium text-gray-900 font-mono ml-1">
                {tenantId || (isSaasAdmin ? "Platform" : "School")}
              </span>
            </span>
          }
        right={
          <div className="flex items-center gap-3">
            <div className="hidden lg:flex flex-col items-end">
              <span className="text-sm font-medium text-gray-900">{t("role")}</span>
              <span className="text-xs text-gray-500 capitalize">{formatRoles(roles)}</span>
            </div>
            <div className="flex items-center gap-2 pl-4 border-l border-gray-200">
              <button
                type="button"
                onClick={toggleLang}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 text-xs font-bold text-slate-700 hover:border-slate-400 transition"
                title="Switch language English / Kiswahili"
                aria-label="Switch language"
              >
                {lang === "en" ? "EN 🇬🇧 → SW" : "SW 🇰🇪 → EN"}
              </button>
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                {t("sign_out")}
              </Button>
            </div>
          </div>
        }
      />

      <Breadcrumb items={useBreadcrumbs()} />

      <div className="flex">
        {!collapsed && (
          <div
            className="fixed inset-0 z-40 bg-black/40 lg:hidden print:hidden"
            onClick={() => setCollapsed(true)}
            aria-hidden="true"
          />
        )}
        <aside
          id="primary-navigation"
          className={`fixed inset-y-0 left-0 z-50 w-64 shrink-0 bg-white border-r border-gray-200 transform transition-transform duration-300 ease-in-out print:hidden ${
            collapsed ? "-translate-x-full" : "translate-x-0"
          } lg:relative lg:translate-x-0`}
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between px-4 pt-4 pb-1 lg:hidden">
              <span className="text-sm font-bold text-slate-700">Menu</span>
              <button
                type="button"
                className="p-2 -mr-2 rounded-lg text-gray-500 hover:bg-gray-100"
                aria-label="Close navigation"
                onClick={() => setCollapsed(true)}
              >
                ×
              </button>
            </div>
            <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {canSeeItem(TOP_ITEM) && (
                <NavLink
                  key={TOP_ITEM.path}
                  to={TOP_ITEM.path}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition ${
                      isActive
                        ? "bg-brand-800/10 text-brand-800 font-medium"
                        : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                    }`
                  }
                  end
                >
                  <RenderIcon path={TOP_ITEM.path} className="w-5 h-5" />
                  {t(TOP_ITEM.label)}
                </NavLink>
              )}
              {utilityItems.map((item) => (                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition ${
                      isActive
                        ? "bg-brand-800/10 text-brand-800 font-medium"
                        : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                    }`
                  }
                >
                  <RenderIcon path={item.path} className="w-5 h-5" />
                  {isKey(item.label) ? t(item.label) : item.label}
                  {badges[item.path] != null && item.path === "/dashboard" ? null : (
                    <span className={`ml-auto text-[10px] font-bold financial-data ${typeof badges[item.path] === "string" ? "text-emerald-700" : "text-gray-400"}`}>
                      {String(badges[item.path])}
                    </span>
                  )}
                </NavLink>
              ))}
              {SECTION_GROUPS.map((group) => {
                const items = group.items.filter((item) =>
                  (ALL_ITEM_ROLES[item.path] || []).some((r) => roles.includes(r))
                );
                if (!items.length) return null;
                const isOpen = !!openSections[group.id];
                return (
                  <div key={group.id}>
                    <button
                      type="button"
                      className="w-full flex items-center justify-between px-3 py-2 mt-2 text-[11px] font-bold uppercase tracking-wider text-gray-400 hover:text-gray-600 transition"
                      onClick={() => setOpenSections((o) => ({ ...o, [group.id]: !o[group.id] }))}
                      aria-expanded={isOpen}
                    >
                      <span>{lang === "sw" ? SECTION_LABELS_SW[group.id] : SECTION_LABELS[group.id]}</span>
                      <span className="flex items-center gap-1 text-gray-300 normal-case font-normal">
                        {items.length}
                        <span className={`transition-transform ${isOpen ? "rotate-90" : ""}`}>›</span>
                      </span>
                    </button>
                    {isOpen && (
                      <div className="space-y-1 mt-1">
                        {items.map((item) => (
                          <NavLink
                            key={item.path}
                            to={item.path}
                            className={({ isActive }) =>
                              `flex items-center gap-3 pl-6 pr-3 py-2 rounded-xl text-sm transition ${
                                isActive
                                  ? "bg-brand-800/10 text-brand-800 font-medium"
                                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                              }`
                            }
                          >
                            <RenderIcon path={item.path} className="w-4 h-4" />
                            {isKey(item.label) ? t(item.label) : item.label}
                          </NavLink>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {canSeeItem(BOTTOM_ITEM) && (
                <div className="pt-2 mt-2 border-t border-gray-100">
                  <NavLink
                    key={BOTTOM_ITEM.path}
                    to={BOTTOM_ITEM.path}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition ${
                        isActive
                          ? "bg-brand-800/10 text-brand-800 font-medium"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      }`
                    }
                  >
                    <RenderIcon path={BOTTOM_ITEM.path} className="w-5 h-5" />
                    {t(BOTTOM_ITEM.label)}
                  </NavLink>
                </div>
              )}
            </nav>
            <div className="p-3 border-t border-gray-100 lg:hidden">
              <Button variant="ghost" fullWidth onClick={handleLogout} size="sm">
                {t("sign_out")}
              </Button>
            </div>
          </div>
        </aside>

        {/* Finance and admin tables opt into compact density; every other
            surface keeps the comfortable phone-first sizes. */}
        <div
          className={`flex-1 min-w-0 p-6 print:p-0 ${
            location.pathname.startsWith("/finance") ? "density-compact" : ""
          }`}
        >
          {showRecoveryHint && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden"
            >
              <div>
                <strong>Protect your account.</strong> Add three security questions so you can
                reset your password yourself instead of waiting for platform support.
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <NavLink to="/profile" className="font-semibold underline" onClick={dismissRecoveryHint}>
                  Set up now
                </NavLink>
                <button
                  type="button"
                  onClick={dismissRecoveryHint}
                  className="text-xs text-amber-800 underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {children ?? <Outlet />}
        </div>
      </div>
    </div>
  );
}

const ICON_MAP: Record<string, React.ElementType> = {
  "/dashboard": LayoutIcon,
  "/school": School,
  "/integrations": PlugZap,
  "/calendar": Calendar,
  "/staff": Users,
  "/learners": GraduationCap,
  "/finance/fee-categories": FileText,
  "/finance/fee-structures": FileText,
  "/finance/invoices": Receipt,
  "/finance/payments": CreditCard,
  "/finance/money-in": Receipt,
  "/finance/mpesa": Smartphone,
  "/finance/reconciliation": Scale,
  "/grades-streams": Layers,
  "/teaching-allocation": UserCheck,
  "/curriculum": BookOpen,
  "/assessment": ClipboardList,
  "/reports": BarChart3,
  "/comms": Mail,
  "/compliance": ShieldCheck,
  "/attendance": Clock,
  "/knec": FileText,
  "/platform/operations": Settings,
  "/parent": User2,
  "/profile": User,
};

function iconFor(path: string): React.ElementType {
  return ICON_MAP[path] ?? User;
}

function RenderIcon({ path, className }: { path: string; className?: string }) {
  const Icon = iconFor(path);
  return <Icon className={className ?? "w-5 h-5"} strokeWidth={1.5} />;
}

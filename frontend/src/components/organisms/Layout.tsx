import React, { ReactNode, useState, useEffect } from "react";
import { NavLink, useLocation, Outlet, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../../lib/authStore";
import { api } from "../../lib/api";
import { warnIfPendingOnLogout } from "../../lib/sync";
import Button from "../atoms/Button";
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
  Scale,
  TrendingUp,
  Layers,
  UserCheck,
  Shield,
  BookOpen,
  ClipboardList,
  BarChart3,
  Mail,
  ShieldCheck,
  ShieldAlert,
  FileCheck2,
  Archive,
  FileSearch,
  Clock,
  User2,
  User,
  QrCode,
  Utensils,
  Search,
  Menu,
  X,
  ChevronRight,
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
import TenantSwitcher, { formatTermDates, type TenantMembership } from "../molecules/TenantSwitcher";
import { getActiveTenantSubdomain } from "../../utils/tenantResolver";
import { toast } from "../../lib/toast";
import { hasRoleCapability, useCustomizationsStore, type RoleCapabilityKey } from "../../lib/customizations";
import { useTheme } from "../../lib/theme";
import OnboardingTour from "./OnboardingTour";
import SkipLink from "../atoms/SkipLink";

interface LayoutProps {
  children?: ReactNode;
}

type SideItem = { path: string; label: string };

const SECTION_GROUPS: { id: string; label: string; items: SideItem[] }[] = [
  {
    id: "people",
    label: "nav_people",
    items: [
      { path: "/learners", label: "learners" },
      { path: "/grades-streams", label: "grades_streams" },
      { path: "/teaching-allocation", label: "teaching_allocation" },
      { path: "/timetable", label: "timetable" },
      { path: "/staff", label: "staff" },
    ],
  },
  {
    id: "finance",
    label: "nav_finance",
    items: [
      { path: "/finance/invoices", label: "invoices" },
      { path: "/finance/payments", label: "payments" },
      { path: "/finance/money-in", label: "money_in" },
      { path: "/finance/credits", label: "credits" },
      { path: "/finance/refunds", label: "refunds" },
      { path: "/finance/adjustments", label: "adjustments" },
      { path: "/finance/mpesa", label: "mpesa_ledger" },
      { path: "/finance/stk", label: "mpesa_stk" },
      { path: "/finance/statement", label: "learner_statement" },
      { path: "/finance/fee-categories", label: "fee_categories" },
      { path: "/finance/fee-structures", label: "fee_structures" },
      { path: "/finance/capitation", label: "capitation" },
      { path: "/finance/reconciliation", label: "reconciliation" },
      { path: "/finance/holding-tank", label: "Holding Tank" },
      { path: "/finance/value-ledger", label: "value_ledger" },
      { path: "/finance/receipt-sequences", label: "receipt_sequences" },
    ],
  },
  {
    id: "operations",
    label: "nav_operations",
    items: [
      { path: "/finance/in-kind", label: "in_kind_intake" },
      { path: "/finance/kitchen", label: "kitchen_requisitions" },
      { path: "/kitchen/burn-down", label: "Kitchen Burn-Down" },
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
      { path: "/compliance", label: "compliance" },
      { path: "/knec", label: "knec" },
    ],
  },
  {
    id: "system",
    label: "nav_system",
    items: [
      { path: "/school", label: "school" },
      { path: "/billing", label: "Billing" },
      { path: "/integrations", label: "integrations" },
      { path: "/modules", label: "Module Settings" },
      { path: "/gate/admin", label: "gate_admin" },
      { path: "/gate", label: "gate_terminal" },
    ],
  },
];

const TOP_ITEM: SideItem = { path: "/dashboard", label: "dashboard" };
const BOTTOM_ITEM: SideItem = { path: "/profile", label: "profile" };

const ALL_ITEM_ROLES: Record<string, readonly string[]> = {
  "/dashboard": [...ADMIN_ROLES, "BURSAR"],
  "/profile": ["SCHOOL_ADMIN", "HEAD", "DEPUTY", "BURSAR", "CLERK", "TEACHER", "PARENT", "GUARDIAN", "ADMIN"],
  "/learners": [...ADMIN_ROLES, "BURSAR", "TEACHER"],
  "/grades-streams": SCHOOL_ADMIN_ROLES,
  "/teaching-allocation": SCHOOL_ADMIN_ROLES,
  "/timetable": ADMIN_ROLES,
  "/staff": ADMIN_ROLES,
  "/finance/invoices": FINANCE_ROLES,
  "/finance/payments": FINANCE_ROLES,
  "/finance/money-in": FINANCE_ROLES,
  "/finance/credits": FINANCE_ROLES,
  "/finance/refunds": FINANCE_ROLES,
  "/finance/adjustments": FINANCE_ROLES,
  "/finance/mpesa": FINANCE_ROLES,
  "/finance/stk": FINANCE_ROLES,
  "/finance/statement": FINANCE_ROLES,
  "/finance/fee-categories": FINANCE_ROLES,
  "/finance/fee-structures": FINANCE_ROLES,
  "/finance/capitation": FINANCE_ROLES,
  "/finance/reconciliation": FINANCE_ROLES,
  "/finance/holding-tank": FINANCE_ROLES,
  "/finance/value-ledger": FINANCE_ROLES,
  "/finance/receipt-sequences": FINANCE_ROLES,
  "/finance/in-kind": FINANCE_ROLES,
  "/finance/kitchen": FINANCE_ROLES,
  "/kitchen/burn-down": FINANCE_ROLES,
  "/calendar": [...ADMIN_ROLES, "TEACHER"],
  "/curriculum": [...ACADEMIC_ROLES, "TEACHER"],
  "/assessment": [...ACADEMIC_ROLES, "TEACHER"],
  "/reports": [...ACADEMIC_ROLES, "TEACHER"],
  "/attendance": [...ADMIN_ROLES, "TEACHER"],
  "/comms": [...ADMIN_ROLES, "BURSAR"],
  "/compliance": SCHOOL_ADMIN_ROLES,
  "/knec": SCHOOL_ADMIN_ROLES,
  "/school": SCHOOL_ADMIN_ROLES,
  "/billing": SCHOOL_ADMIN_ROLES,
  "/integrations": SCHOOL_ADMIN_ROLES,
  "/modules": SCHOOL_ADMIN_ROLES,
  "/gate/admin": SCHOOL_ADMIN_ROLES,
  "/gate": ACADEMIC_ROLES,
};

const ITEM_CAPABILITIES: Partial<Record<string, RoleCapabilityKey>> = {
  "/learners": "view_learners",
  "/staff": "manage_staff",
  "/teaching-allocation": "manage_staff",
  "/finance/invoices": "manage_fees_and_invoices",
  "/finance/payments": "manage_fees_and_invoices",
  "/finance/money-in": "manage_fees_and_invoices",
  "/finance/credits": "manage_fees_and_invoices",
  "/finance/refunds": "manage_fees_and_invoices",
  "/finance/adjustments": "manage_fees_and_invoices",
  "/finance/mpesa": "manage_fees_and_invoices",
  "/finance/stk": "manage_fees_and_invoices",
  "/finance/statement": "manage_fees_and_invoices",
  "/finance/fee-categories": "manage_fees_and_invoices",
  "/finance/fee-structures": "manage_fees_and_invoices",
  "/finance/capitation": "manage_fees_and_invoices",
  "/finance/reconciliation": "manage_fees_and_invoices",
  "/finance/holding-tank": "manage_fees_and_invoices",
  "/finance/value-ledger": "manage_fees_and_invoices",
  "/finance/receipt-sequences": "manage_fees_and_invoices",
  "/finance/in-kind": "manage_fees_and_invoices",
  "/finance/kitchen": "manage_fees_and_invoices",
  "/assessment": "enter_marks",
  "/reports": "publish_reports",
  "/attendance": "mark_attendance",
  "/gate/admin": "manage_gate_tags",
  "/school": "customize_school_settings",
  "/integrations": "customize_school_settings",
};

function sectionForPath(path: string): string | null {
  if (path.startsWith("/compliance")) return "outreach";
  return SECTION_GROUPS.find((g) => g.items.some((i) => i.path === path))?.id ?? null;
}

const LABEL_KEYS = new Set([
  "learners", "grades_streams", "teaching_allocation", "staff", "invoices", "payments", "money_in",
  "credits", "refunds", "adjustments", "capitation", "receipt_sequences",
  "fee_categories", "fee_structures", "mpesa_ledger", "reconciliation",
  "calendar", "curriculum", "assessment", "reports", "attendance", "comms", "compliance",
  "knec", "school", "integrations", "gate_admin", "gate_terminal", "dashboard", "profile",
]);

function isKey(label: string) {
  return LABEL_KEYS.has(label.trim());
}

const SECTION_LABELS: Record<string, string> = {
  people: "People",
  finance: "Finance",
  operations: "Operations & Feeding",
  academics: "Academics",
  outreach: "Outreach & Compliance",
  system: "System",
};

const SECTION_LABELS_SW: Record<string, string> = {
  people: "Watu",
  finance: "Fedha",
  operations: "Uendeshaji na Chakula",
  academics: "Elimu na Masomo",
  outreach: "Ushirikiano na Ufuatiliaji",
  system: "Mfumo",
};

interface PaletteState {
  open: boolean;
  query: string;
}

const NAV_PAGES: { keys: string; label: string; path: string }[] = [
  { keys: "dashboard overview kpi", label: "Dashboard", path: "/dashboard" },
  { keys: "learners directory students", label: "Learners", path: "/learners" },
  { keys: "grades streams placement", label: "Grades & Streams", path: "/grades-streams" },
  { keys: "teaching allocation subjects teachers", label: "Teaching Allocation", path: "/teaching-allocation" },
  { keys: "timetable periods lesson cards generate export", label: "Timetable", path: "/timetable" },
  { keys: "staff faculty", label: "Staff", path: "/staff" },
  { keys: "invoices billing invoicing", label: "Invoices", path: "/finance/invoices" },
  { keys: "payments settlements receiving cash", label: "Payments", path: "/finance/payments" },
  { keys: "money in cash desk receipts today", label: "Money In", path: "/finance/money-in" },
  { keys: "credits overpayments prepayment credit notes", label: "Fee Credits & Overpayments", path: "/finance/credits" },
  { keys: "refunds refund approvals payout overpayment", label: "Fee Refunds", path: "/finance/refunds" },
  { keys: "adjustments waivers discounts invoice correction", label: "Adjustments", path: "/finance/adjustments" },
  { keys: "mpesa mobile money receipts suspense reconcile", label: "M-Pesa Ledger", path: "/finance/mpesa" },
  { keys: "stk push prompt request mpesa", label: "M-Pesa STK", path: "/finance/stk" },
  { keys: "statement learner fees balance ledger", label: "Fee Statement", path: "/finance/statement" },
  { keys: "fee categories classification", label: "Fee Categories", path: "/finance/fee-categories" },
  { keys: "fee structures matrix", label: "Fee Structures", path: "/finance/fee-structures" },
  { keys: "capitation government grants receipts", label: "Capitation", path: "/finance/capitation" },
  { keys: "reconciliation matching", label: "Reconciliation", path: "/finance/reconciliation" },
  { keys: "holding tank suspense unmatched allocation", label: "Holding Tank", path: "/finance/holding-tank" },
  { keys: "receipt sequences numbering", label: "Receipt Sequences", path: "/finance/receipt-sequences" },
  { keys: "value ledger revenue expenses surplus net position inventory", label: "Value Ledger", path: "/finance/value-ledger" },
  { keys: "in-kind intake produce maize kitchen inventory", label: "In-Kind Intake", path: "/finance/in-kind" },
  { keys: "kitchen requisitions store recipe meals", label: "Kitchen Requisitions", path: "/finance/kitchen" },
  { keys: "kitchen burn down food", label: "Kitchen Burn-Down", path: "/kitchen/burn-down" },
  { keys: "calendar terms year", label: "Academic Calendar", path: "/calendar" },
  { keys: "curriculum cbc areas", label: "Curriculum", path: "/curriculum" },
  { keys: "assessment exams events", label: "Assessment", path: "/assessment" },
  { keys: "reports report cards", label: "Reports", path: "/reports" },
  { keys: "attendance register", label: "Attendance", path: "/attendance" },
  { keys: "comms messages broadcast communications", label: "Communications", path: "/comms" },
  { keys: "compliance odpc gdpr audit trail", label: "Compliance (ODPC)", path: "/compliance" },
  { keys: "breach register incident log", label: "Breach Register", path: "/compliance/breach-register" },
  { keys: "consent notices privacy gdpr", label: "Consent Notices", path: "/compliance/consent-notices" },
  { keys: "dsr requests data subject access", label: "DSR Requests", path: "/compliance/dsr-requests" },
  { keys: "retention policies data lifecycle", label: "Retention Policies", path: "/compliance/retention-policies" },
  { keys: "dpia impact assessment privacy", label: "DPIA", path: "/compliance/dpia" },
  { keys: "knec ministry submissions", label: "KNEC", path: "/knec" },
  { keys: "gate terminal kiosk scanning badges rfid", label: "Gate Terminal", path: "/gate" },
  { keys: "gate admin devices tags policy pairing rfid", label: "Gate Admin", path: "/gate/admin" },
  { keys: "school profile settings", label: "School Profile", path: "/school" },
  { keys: "integrations daraja webhooks api", label: "Integrations", path: "/integrations" },
];

export default function Layout({ children }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const { roles, tenantId, clearAuth } = useAuthStore();
  const [collapsed, setCollapsed] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );
  const location = useLocation();
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem("app_lang") || i18n.language || "en";
    } catch {
      return "en";
    }
  });
  const [palette, setPalette] = useState<PaletteState>({ open: false, query: "" });
  const [badges, setBadges] = useState<Record<string, number | string | null>>({});
  const [moduleFlags, setModuleFlags] = useState<Record<string, boolean>>({});
  const [showRecoveryHint, setShowRecoveryHint] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [memberships, setMemberships] = useState<TenantMembership[]>([]);
  const setAuth = useAuthStore((s) => s.setAuth);
  const rolePermissions = useCustomizationsStore((s) => s.data.role_permissions);
  const loadCustomizations = useCustomizationsStore((s) => s.load);
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setCollapsed(!mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (window.innerWidth < 1024) setCollapsed(true);
    setPalette((p) => (p.open ? { ...p, open: false } : p));
    window.scrollTo(0, 0);
  }, [location.pathname]);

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

  const toggleLang = () => {
    const next = lang === "en" ? "sw" : "en";
    setLang(next);
    try {
      localStorage.setItem("app_lang", next);
    } catch {
      /* private mode */
    }
    i18n.changeLanguage(next);
  };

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

  useEffect(() => {
    void loadCustomizations(tenantId);
  }, [tenantId, loadCustomizations]);

  useEffect(() => {
    const isSchoolAdmin = roles.some((r) => SCHOOL_ADMIN_ROLES.includes(r as any));
    if (!isSchoolAdmin || !tenantId) return;
    let alive = true;
    api
      .get("/admin/modules")
      .then((r) => {
        if (alive) setModuleFlags(r.data?.modules ?? {});
      })
      .catch(() => {
        /* keep defaults */
      });
    return () => {
      alive = false;
    };
  }, [tenantId, roles]);

  useEffect(() => {
    const numericRoles = ["ADMIN", "SCHOOL_ADMIN", "HEAD", "DEPUTY", "BURSAR"];
    if (!roles.some((r) => numericRoles.includes(r))) return;
    let alive = true;
    (async () => {
      const safe = async (p: string): Promise<any> => {
        try {
          return (await api.get(p)).data;
        } catch {
          return null;
        }
      };
      const [learners, invoices, mems] = await Promise.all([
        safe("/learners"),
        safe("/finance/invoices"),
        safe("/me/memberships"),
      ]);
      if (!alive) return;
      setBadges({
        "/learners": Array.isArray(learners) ? learners.length : null,
        "/finance/invoices": Array.isArray(invoices) ? invoices.length : null,
      });
      if (Array.isArray(mems)) setMemberships(mems);
    })();
    return () => {
      alive = false;
    };
  }, [roles, tenantId]);

  const isSaasAdmin = roles.includes("SAAS_ADMIN");
  // Quick-jump must not offer school switching on a school address.
  const hostedSchool = getActiveTenantSubdomain();
  const navigate = useNavigate();
  const navTo = (p: string) => navigate(p);

  useEffect(() => {
    try {
      if (sessionStorage.getItem("recovery_hint_dismissed") === "1") return;
    } catch {
      /* private mode */
    }
    let alive = true;
    api
      .get("/me/security-questions")
      .then((r) => {
        if (alive && r.data && r.data.configured === false) setShowRecoveryHint(true);
      })
      .catch(() => {
        /* offline or unauthenticated; skip the hint */
      });
    return () => {
      alive = false;
    };
  }, []);

  const dismissRecoveryHint = () => {
    setShowRecoveryHint(false);
    try {
      sessionStorage.setItem("recovery_hint_dismissed", "1");
    } catch {
      /* private mode */
    }
  };

  const utilityItems: SideItem[] = [
    ...(roles.includes("PARENT") || roles.includes("GUARDIAN") ? [{ path: "/parent", label: "Parent Portal" }] : []),
  ];

  const allowed = (path: string) => {
    const baseAllowed = (ALL_ITEM_ROLES[path] || []).some((r) => roles.includes(r));
    const cap = ITEM_CAPABILITIES[path];
    if (cap && hasRoleCapability(roles, cap, rolePermissions)) {
      // fall through to module checks below
    } else if (!baseAllowed) {
      return false;
    }
    // Hide menus for modules the school has turned off.
    if ((path === "/comms" || path === "/comms/compose") && moduleFlags.COMMS === false) {
      return false;
    }
    return true;
  };
  const canSeeItem = (item: SideItem) => allowed(item.path);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
    const cur = sectionForPath(location.pathname);
    return cur ? { [cur]: true } : { people: true };
  });
  useEffect(() => {
    const cur = sectionForPath(location.pathname);
    if (cur) setOpenSections((o) => (o[cur] ? o : { ...o, [cur]: true }));
  }, [location.pathname]);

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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      {/* Keyboard users land here first, so they can jump the 30 nav links. */}
      <SkipLink />
      {palette.open && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950 dark:bg-slate-950/50 backdrop-blur-sm flex items-start justify-center pt-24 px-4"
          onClick={() => setPalette({ open: false, query: "" })}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Quick navigation"
            className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 px-4">
              <Search className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
              <input
                autoFocus
                value={palette.query}
                onChange={(e) => setPalette((p) => ({ ...p, query: e.target.value }))}
                placeholder="Jump to page, receipt:QHK8921JK, or learner:ADM-103"
                className="w-full py-3 text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50 placeholder:text-slate-500 dark:text-slate-400 outline-none"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const q = palette.query.trim();
                    const lr = q.match(/^learner:\s*(\S+)/i);
                    const rc = q.match(/^receipt:\s*(\S+)/i);
                    let dest = NAV_PAGES.find(
                      (n) =>
                        n.keys.toLowerCase().includes(q.toLowerCase()) ||
                        n.label.toLowerCase().includes(q.toLowerCase()),
                    )?.path;
                    if (lr) dest = `/learners`;
                    if (rc) dest = `/finance/mpesa?focus=${encodeURIComponent(rc[1])}`;
                    if (dest) {
                      setPalette({ open: false, query: "" });
                      navTo(dest);
                    }
                  }
                }}
              />
            </div>
            <div className="max-h-72 overflow-y-auto text-sm">
              {(() => {
                const q = palette.query.trim().toLowerCase();
                const schoolHits =
                  memberships.length > 1 && !hostedSchool
                    ? memberships.filter(
                        (m) =>
                          !q ||
                          q.includes("switch") ||
                          q.includes("school") ||
                          m.school_name.toLowerCase().includes(q) ||
                          m.subdomain.toLowerCase().includes(q),
                      )
                    : [];
                const hits = NAV_PAGES.filter(
                  (n) =>
                    !q ||
                    n.keys.includes(q) ||
                    n.label.toLowerCase().includes(q) ||
                    (q.startsWith("/") && n.path.startsWith(q)),
                );
                if (q.startsWith("receipt:")) {
                  return (
                    <div className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                      Press Enter to open the forensic ledger for{" "}
                      <b className="font-mono text-slate-900 dark:text-slate-100 dark:text-slate-50">{palette.query.split(":")[1]}</b>
                    </div>
                  );
                }
                if (q.startsWith("learner:")) {
                  return (
                    <div className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                      Press Enter to open the Learner Directory
                    </div>
                  );
                }
                if (!hits.length && !schoolHits.length) {
                  return <div className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">No matches</div>;
                }
                return (
                  <>
                    {schoolHits.map((m) => {
                      const isCur = m.tenant_id === tenantId;
                      const termTxt = m.active_term?.term_label || "No active term";
                      const winTxt = formatTermDates(m.active_term);
                      return (
                        <button
                          key={`switch-${m.tenant_id}`}
                          type="button"
                          onClick={async () => {
                            setPalette({ open: false, query: "" });
                            if (isCur) return;
                            try {
                              const { data } = await api.post("/auth/tenant/switch", { tenant_id: m.tenant_id });
                              const pair = data?.token_pair;
                              if (pair?.access_token) {
                                setAuth(pair.access_token, pair.refresh_token, data.user_id, data.tenant_id, data.roles ?? []);
                                toast(`Switched to ${m.school_name} · ${termTxt}`, { type: "success" });
                              }
                            } catch {
                              toast("Failed to switch workspace", { type: "error" });
                            }
                          }}
                          className="w-full text-left px-4 py-2.5 hover:bg-brand-50/50 border-b border-slate-100 dark:border-slate-700 dark:border-slate-600 flex items-center justify-between focus-visible:outline-none focus-visible:bg-slate-100 dark:bg-slate-800"
                        >
                          <span className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate">
                            {isCur ? `Active: ${m.school_name}` : `Switch to ${m.school_name}`}
                          </span>
                          <span className="text-xs text-success font-medium whitespace-nowrap shrink-0 tabular-nums">
                            {termTxt}{winTxt ? ` · ${winTxt}` : ""}
                          </span>
                        </button>
                      );
                    })}
                    {hits.slice(0, 8).map((n) => (
                      <button
                        key={n.path}
                        type="button"
                        onClick={() => {
                          setPalette({ open: false, query: "" });
                          navTo(n.path);
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-700 dark:border-slate-600 flex items-center justify-between focus-visible:outline-none focus-visible:bg-slate-100 dark:bg-slate-800"
                      >
                        <span className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{n.label}</span>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{n.path}</span>
                      </button>
                    ))}
                  </>
                );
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
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
              aria-label={collapsed ? "Open navigation" : "Close navigation"}
              aria-expanded={!collapsed}
              aria-controls="primary-navigation"
              onClick={() => setCollapsed((c) => !c)}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="font-display font-bold tracking-tight text-brand-800 text-lg whitespace-nowrap">
              Termly
            </span>
          </>
        }
        center={
          <div className="flex items-center gap-3">
            {isSaasAdmin ? (
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 whitespace-nowrap">
                Platform View
              </span>
            ) : (
              <TenantSwitcher />
            )}
            <button
              type="button"
              onClick={() => setPalette({ open: true, query: "" })}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800 hover:border-slate-400 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
            >
              <Search className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Quick jump…</span>
              <kbd className="rounded bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border border-slate-200 dark:border-slate-700 dark:border-slate-600">
                ⌘K
              </kbd>
            </button>
          </div>
        }
        right={
          <div className="flex items-center gap-2.5">
            <span className="hidden xl:inline-block text-xs font-medium text-slate-500 dark:text-slate-400 capitalize whitespace-nowrap">
              {formatRoles(roles)}
            </span>
            <div className="flex items-center gap-2 pl-3 border-l border-slate-200 dark:border-slate-700 dark:border-slate-600">
              <button
                type="button"
                onClick={toggleLang}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
                title="Switch language English / Kiswahili"
                aria-label="Switch language"
              >
                {lang === "en" ? "EN / SW" : "SW / EN"}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors whitespace-nowrap"
                title="Toggle dark mode"
                aria-label="Toggle dark mode"
              >
                {theme === "dark" ? "Light" : "Dark"}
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
            className="fixed inset-0 z-40 bg-slate-950 dark:bg-slate-950/50 lg:hidden print:hidden"
            onClick={() => setCollapsed(true)}
            aria-hidden="true"
          />
        )}
        <aside
          id="primary-navigation"
          style={{ backgroundColor: "var(--school-primary)" }}
          className={`fixed inset-y-0 left-0 z-50 w-64 shrink-0 bg-brand-800 border-r border-brand-900/40 text-slate-100 dark:text-slate-50 transform transition-transform duration-200 ease-out print:hidden ${
            collapsed ? "-translate-x-full" : "translate-x-0"
          } lg:relative lg:translate-x-0`}
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between px-4 pt-4 pb-2 border-b border-white dark:border-slate-800/10 lg:hidden">
              <span className="font-display text-sm font-bold text-white">Termly</span>
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
                aria-label="Close navigation"
                onClick={() => setCollapsed(true)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {canSeeItem(TOP_ITEM) && (
                <NavLink
                  key={TOP_ITEM.path}
                  to={TOP_ITEM.path}
                  className={({ isActive }) =>
                    `nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                      isActive
                        ? "bg-white dark:bg-slate-800/10 text-white shadow-sm"
                        : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                    }`
                  }
                  end
                >
                  <RenderIcon path={TOP_ITEM.path} className="w-4 h-4 shrink-0" />
                  {t(TOP_ITEM.label)}
                </NavLink>
              )}
              {utilityItems.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    `nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                      isActive
                        ? "bg-white dark:bg-slate-800/10 text-white shadow-sm"
                        : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                    }`
                  }
                >
                  <RenderIcon path={item.path} className="w-4 h-4 shrink-0" />
                  {isKey(item.label) ? t(item.label) : item.label}
                </NavLink>
              ))}
              {SECTION_GROUPS.map((group) => {
                const items = group.items.filter((item) => allowed(item.path));
                if (!items.length) return null;
                const isOpen = !!openSections[group.id];
                return (
                  <div key={group.id} className="pt-2">
                    <button
                      type="button"
                      className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-semibold text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-white rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 transition-colors"
                      onClick={() => setOpenSections((o) => ({ ...o, [group.id]: !o[group.id] }))}
                      aria-expanded={isOpen}
                    >
                      <span>{lang === "sw" ? SECTION_LABELS_SW[group.id] : SECTION_LABELS[group.id]}</span>
                      <span className="flex items-center gap-1 text-slate-400 dark:text-slate-400 font-normal tabular-nums">
                        {items.length}
                        <ChevronRight
                          className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-90" : ""}`}
                          aria-hidden="true"
                        />
                      </span>
                    </button>
                    {isOpen && (
                      <div className="space-y-0.5 mt-1">
                        {items.map((item) => {
                          const isComplianceGroup =
                            item.path === "/compliance" && location.pathname.startsWith("/compliance");
                          return (
                            <NavLink
                              key={item.path}
                              to={item.path}
                              className={({ isActive }) =>
                                `nav-item flex items-center gap-3 pl-5 pr-3 py-2 rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                                  isActive || isComplianceGroup
                                    ? "bg-white dark:bg-slate-800/10 text-white font-medium shadow-sm"
                                    : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                                }`
                              }
                            >
                              <RenderIcon path={item.path} className="w-4 h-4 shrink-0" />
                              <span className="truncate">
                                {isKey(item.label) ? t(item.label) : item.label}
                              </span>
                              {badges[item.path] != null && (
                                <span className="ml-auto text-xs font-medium tabular-nums text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                                  {String(badges[item.path])}
                                </span>
                              )}
                            </NavLink>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {canSeeItem(BOTTOM_ITEM) && (
                <div className="pt-2 mt-2 border-t border-white dark:border-slate-800/10">
                  <NavLink
                    key={BOTTOM_ITEM.path}
                    to={BOTTOM_ITEM.path}
                    className={({ isActive }) =>
                      `nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                        isActive
                          ? "bg-white dark:bg-slate-800/10 text-white shadow-sm"
                          : "text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 hover:text-white"
                      }`
                    }
                  >
                    <RenderIcon path={BOTTOM_ITEM.path} className="w-4 h-4 shrink-0" />
                    {t(BOTTOM_ITEM.label)}
                  </NavLink>
                </div>
              )}
            </nav>
            <div className="px-4 py-3 border-t border-white dark:border-slate-800/10">
              <p className="text-xs text-slate-400 dark:text-slate-400">
                Termly School Platform
              </p>
            </div>
          </div>
        </aside>

        {/* Finance and admin tables opt into compact density; every other
            surface keeps the comfortable phone-first sizes. */}
        <main
          id="main-content"
          tabIndex={-1}
          className={`flex-1 min-w-0 p-5 md:p-6 lg:p-8 print:p-0 focus:outline-none ${
            location.pathname.startsWith("/finance") ? "density-compact" : ""
          }`}
        >
          {showRecoveryHint && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning-50 px-4 py-3 text-sm text-warning-700 print:hidden"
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
                  className="text-xs font-medium text-warning-700 underline hover:opacity-80"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          <React.Fragment key={tenantId || "default"}>{children ?? <Outlet />}</React.Fragment>
          <OnboardingTour />
        </main>
      </div>
      <div className="fixed bottom-6 right-6 z-50 print:hidden">
        {fabOpen && (
          <div className="mb-3 flex flex-col items-end gap-2">
            {roles.some((r) => (ADMIN_ROLES as readonly string[]).includes(r)) && (
              <NavLink to="/events" className="rounded-full bg-white dark:bg-slate-800 px-4 py-2 text-sm shadow-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 hover:bg-slate-50 dark:bg-slate-900">{t("new_event")}</NavLink>
            )}
            {allowed("/learners") && (
              <NavLink to="/learners" className="rounded-full bg-white dark:bg-slate-800 px-4 py-2 text-sm shadow-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 hover:bg-slate-50 dark:bg-slate-900">{t("add_learner")}</NavLink>
            )}
            {allowed("/attendance") && (
              <NavLink to="/attendance" className="rounded-full bg-white dark:bg-slate-800 px-4 py-2 text-sm shadow-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 hover:bg-slate-50 dark:bg-slate-900">{t("take_attendance")}</NavLink>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={() => setFabOpen((v) => !v)}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-800 text-white shadow-lg hover:bg-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          aria-label={t("quick_actions")}
        >
          +
        </button>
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
  "/finance/credits": CreditCard,
  "/finance/refunds": Receipt,
  "/finance/adjustments": FileText,
  "/finance/mpesa": Smartphone,
  "/finance/capitation": FileText,
  "/finance/receipt-sequences": FileText,
  "/finance/stk": Smartphone,
  "/finance/statement": Receipt,
  "/finance/reconciliation": Scale,
  "/finance/holding-tank": Scale,
  "/finance/value-ledger": TrendingUp,
  "/finance/in-kind": Utensils,
  "/finance/kitchen": Utensils,
  "/kitchen/burn-down": Utensils,
  "/grades-streams": Layers,
  "/teaching-allocation": UserCheck,
  "/timetable": Calendar,
  "/curriculum": BookOpen,
  "/assessment": ClipboardList,
  "/reports": BarChart3,
  "/comms": Mail,
  "/compliance": ShieldCheck,
  "/compliance/breach-register": ShieldAlert,
  "/compliance/consent-notices": FileCheck2,
  "/compliance/dsr-requests": UserCheck,
  "/compliance/retention-policies": Archive,
  "/compliance/dpia": FileSearch,
  "/attendance": Clock,
  "/knec": FileText,
  "/gate/admin": Shield,
  "/gate": QrCode,
  "/parent": User2,
  "/profile": User,
};

function iconFor(path: string): React.ElementType {
  return ICON_MAP[path] ?? User;
}

function RenderIcon({ path, className }: { path: string; className?: string }) {
  const Icon = iconFor(path);
  return <Icon className={className ?? "w-4 h-4"} strokeWidth={1.75} aria-hidden="true" />;
}

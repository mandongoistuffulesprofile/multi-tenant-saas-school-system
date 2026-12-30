import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ChevronRight, Home, MoreHorizontal } from "lucide-react";
import { getBreadcrumbLabel, useBreadcrumbLabelVersion } from "../../lib/breadcrumbLabels";

export interface BreadcrumbItem {
  label: string;
  path: string;
}

const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  finance: "Finance",
  invoices: "Invoices",
  payments: "Payments",
  "money-in": "Money In",
  mpesa: "M-Pesa Ledger",
  "fee-categories": "Fee Categories",
  "fee-structures": "Fee Structures",
  reconciliation: "Reconciliation",
  "holding-tank": "Holding Tank",
  credits: "Credits",
  adjustments: "Adjustments",
  refunds: "Refunds",
  learners: "Learners",
  students: "Learners",
  "grades-streams": "Grades & Streams",
  "teaching-allocation": "Teaching Allocation",
  "timetable": "Timetable",
  staff: "Staff",
  calendar: "Academic Calendar",
  curriculum: "Curriculum",
  assessment: "Assessment",
  assessments: "Assessment",
  reports: "Reports",
  cards: "Report Cards",
  print: "Print",
  attendance: "Attendance",
  knec: "KNEC",
  comms: "Communications",
  compose: "Compose",
  compliance: "Compliance",
  "breach-register": "Breach Register",
  "consent-notices": "Consent Notices",
  "dsr-requests": "DSR Requests",
  "retention-policies": "Retention Policies",
  dpia: "DPIA",
  school: "School",
  integrations: "Integrations",
  platform: "Platform",
  tenants: "Tenants",
  onboard: "Onboard School",
  setup: "Setup",
  subscriptions: "Subscriptions",
  impersonate: "Impersonate",
  audit: "Audit Log",
  operations: "Operations",
  desk: "Desk",
  profile: "Profile",
  parent: "Parent Portal",
  teacher: "Teacher Workspace",
  classes: "My Classes",
  grading: "Grading",
  progress: "Progress",
  evidence: "Evidence",
  remarks: "Remarks",
  sync: "Sync Centre",
  kitchen: "Kitchen",
  "burn-down": "Burn-down",
};

const MAX_VISIBLE = 4;

function isOpaqueID(segment: string) {
  return /^[0-9a-f]{8}-[0-9a-f-]{8,}$/i.test(segment) || /^\d+$/.test(segment);
}

function humanise(segment: string) {
  return segment.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function labelFor(item: BreadcrumbItem) {
  const registered = getBreadcrumbLabel(item.path);
  if (registered) return registered;
  if (SEGMENT_LABELS[item.label]) return SEGMENT_LABELS[item.label];
  if (isOpaqueID(item.label)) return "Details";
  return humanise(item.label);
}

function CrumbLink({ item, showHome }: { item: BreadcrumbItem; showHome?: boolean }) {
  return (
    <NavLink
      to={item.path}
      className="flex shrink-0 items-center gap-1 rounded text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 motion-reduce:transition-none"
    >
      {showHome && <Home className="h-4 w-4" aria-hidden="true" />}
      <span className="max-w-[180px] truncate">{labelFor(item)}</span>
    </NavLink>
  );
}

function Separator() {
  return <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400 dark:text-slate-400" aria-hidden="true" />;
}

function HiddenCrumbs({ items }: { items: BreadcrumbItem[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <li ref={wrapRef} className="relative flex shrink-0 items-center gap-1">
      <Separator />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Show ${items.length} hidden level${items.length === 1 ? "" : "s"}`}
        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:bg-slate-200 dark:bg-slate-700/70 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 motion-reduce:transition-none"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <ul className="absolute left-0 top-full z-50 mt-1 min-w-[11rem] rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 py-1 text-xs shadow-lg">
          {items.map((item) => (
            <li key={item.path}>
              <NavLink
                to={item.path}
                onClick={() => setOpen(false)}
                className="block truncate px-3 py-1.5 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:bg-slate-50 dark:bg-slate-900"
              >
                {labelFor(item)}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  useBreadcrumbLabelVersion();

  if (!items.length) return null;

  const needsCollapse = items.length > MAX_VISIBLE;
  const head = items[0];
  const hidden = needsCollapse ? items.slice(1, items.length - 2) : [];
  const tail = needsCollapse ? items.slice(-2) : items.slice(1);
  const last = items[items.length - 1];

  return (
    <nav
      aria-label="Breadcrumb"
      tabIndex={0}
      className="flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/80 px-4 py-2 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-800 md:px-6 print:hidden"
    >
      <ol className="flex items-center gap-1">
        <li className="flex shrink-0 items-center">
          <CrumbLink item={head} showHome={head.path === "/"} />
        </li>

        {hidden.length > 0 && <HiddenCrumbs items={hidden} />}

        {tail.map((item) => {
          const isCurrent = item.path === last.path;
          return (
            <li key={item.path} className="flex shrink-0 items-center gap-1">
              <Separator />
              {isCurrent ? (
                <span
                  className="max-w-[240px] truncate font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 md:max-w-[320px]"
                  aria-current="page"
                  title={labelFor(item)}
                >
                  {labelFor(item)}
                </span>
              ) : (
                <CrumbLink item={item} />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function useBreadcrumbs(): BreadcrumbItem[] {
  const location = useLocation();
  const pathnames = location.pathname.split("/").filter(Boolean);

  const items: BreadcrumbItem[] = [{ label: "dashboard", path: "/" }];

  if (pathnames.length === 1 && pathnames[0] === "dashboard") return items;

  let currentPath = "";
  for (const segment of pathnames) {
    currentPath += `/${segment}`;
    items.push({ label: segment, path: currentPath });
  }

  return items;
}

import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ChevronRight, Home, MoreHorizontal } from "lucide-react";
import { getBreadcrumbLabel, useBreadcrumbLabelVersion } from "../../lib/breadcrumbLabels";

export interface BreadcrumbItem {
  label: string;
  path: string;
}

// Route segments are stable API-facing slugs; these are the human labels shown
// in the chrome. Keep this list aligned with App.tsx. The map only covers
// destinations that appear in the path — record names come from the page via
// useBreadcrumbLabel (src/lib/breadcrumbLabels.ts).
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
};

/** Above this many crumbs the middle collapses into a menu. */
const MAX_VISIBLE = 4;

function isOpaqueID(segment: string) {
  return /^[0-9a-f]{8}-[0-9a-f-]{8,}$/i.test(segment) || /^\d+$/.test(segment);
}

function humanise(segment: string) {
  return segment.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function labelFor(item: BreadcrumbItem) {
  // 1. the page named the record, 2. the route map, 3. opaque ids, 4. slug.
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
      className="flex shrink-0 items-center gap-1 rounded text-gray-500 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 motion-reduce:transition-none"
    >
      {showHome && <Home className="h-4 w-4" aria-hidden="true" />}
      <span className="max-w-[180px] truncate">{labelFor(item)}</span>
    </NavLink>
  );
}

function Separator() {
  return <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-300" aria-hidden="true" />;
}

/** The collapsed middle of a deep path, as a menu of real links. */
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
        className="rounded p-0.5 text-gray-400 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 motion-reduce:transition-none"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <ul className="absolute left-0 top-full z-50 mt-1 min-w-[11rem] rounded-md border border-gray-200 bg-white py-1 text-xs shadow-lg">
          {items.map((item) => (
            <li key={item.path}>
              <NavLink
                to={item.path}
                onClick={() => setOpen(false)}
                className="block truncate px-3 py-1.5 text-gray-600 hover:bg-gray-50 hover:text-slate-900 focus-visible:outline-none focus-visible:bg-gray-50"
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
  // Re-render when a page registers the name of the record it is showing.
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
      // Focusable so a keyboard user can scroll a path that is wider than the
      // viewport; overflow-x alone gives them no way in.
      tabIndex={0}
      className="flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-gray-100 bg-gray-50 px-4 py-2 text-xs text-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-800 md:px-6 md:text-sm print:hidden"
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
                  className="max-w-[240px] truncate font-medium text-gray-900 md:max-w-[320px]"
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

  // The dashboard is already the root crumb; do not repeat it for /dashboard.
  if (pathnames.length === 1 && pathnames[0] === "dashboard") return items;

  let currentPath = "";
  for (const segment of pathnames) {
    currentPath += `/${segment}`;
    items.push({ label: segment, path: currentPath });
  }

  return items;
}

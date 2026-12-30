import { NavLink } from "react-router-dom";
import {
  Archive,
  FileCheck2,
  FileSearch,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";

const TABS = [
  { path: "/compliance", label: "Overview", icon: ShieldCheck, end: true },
  { path: "/compliance/consent-notices", label: "Consent Notices", icon: FileCheck2, end: false },
  { path: "/compliance/dsr-requests", label: "DSR Requests", icon: UserCheck, end: false },
  { path: "/compliance/breach-register", label: "Breach Register", icon: ShieldAlert, end: false },
  { path: "/compliance/retention-policies", label: "Retention Policies", icon: Archive, end: false },
  { path: "/compliance/dpia", label: "DPIA", icon: FileSearch, end: false },
];

export default function ComplianceTabs() {
  return (
    <nav
      aria-label="ODPC compliance sections"
      className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 pb-px"
    >
      {TABS.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.path}
            to={tab.path}
            end={tab.end}
            className={({ isActive }) =>
              `inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 rounded-t-md ${
                isActive
                  ? "border-brand-800 text-brand-800 bg-brand-800/5"
                  : "border-transparent text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900"
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{tab.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

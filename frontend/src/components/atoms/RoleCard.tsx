import React from "react";
import { Calendar, Check } from "lucide-react";

interface RoleCardProps {
  schoolName: string;
  subdomain: string;
  role: string;
  status: string;
  county?: string | null;
  schoolType?: string | null;
  activeTermLabel?: string | null;
  activeTermWindow?: string | null;
  learnerCount?: number;
  isCurrent?: boolean;
  shortcutHint?: string;
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export default function RoleCard({
  schoolName,
  subdomain,
  role,
  status,
  county,
  schoolType,
  activeTermLabel,
  activeTermWindow,
  learnerCount,
  isCurrent = false,
  shortcutHint,
  selected = false,
  disabled = false,
  onClick,
}: RoleCardProps) {
  const base =
    "w-full flex items-start justify-between gap-4 p-4 rounded-xl border transition-colors duration-150 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800";
  const border =
    selected || isCurrent
      ? "border-brand-800 bg-brand-50/60 dark:bg-brand-900/40"
      : "border-slate-200 dark:border-slate-700 dark:border-slate-600 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-700 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 dark:hover:border-slate-600";

  const metaParts = [
    subdomain,
    county || null,
    schoolType || null,
    role,
    typeof learnerCount === "number" ? `${learnerCount} learners` : null,
  ].filter(Boolean);

  // A membership without a status must not take the whole picker down.
  const statusLabel = (status || "active").toLowerCase();
  const isActive = statusLabel === "active";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={isCurrent ? "true" : undefined}
      className={`${base} ${border} disabled:opacity-50 disabled:pointer-events-none`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 dark:text-slate-100 dark:text-slate-50 truncate">{schoolName}</span>
          {isCurrent && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-800 whitespace-nowrap shrink-0">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Current
            </span>
          )}
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5 truncate tabular-nums">
          {metaParts.join(" · ")}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Calendar className="h-3.5 w-3.5 text-slate-400 dark:text-slate-400 dark:text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
            {activeTermLabel ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-300">
                {activeTermLabel}
                {activeTermWindow ? (
                  <span className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 font-normal"> · {activeTermWindow}</span>
                ) : null}
              </span>
            ) : (
              <span className="font-medium text-amber-700 dark:text-amber-300">No active term configured</span>
            )}
          </span>
        </div>
      </div>

      <div className="flex flex-col items-end gap-1.5 shrink-0">
        <span
          className={`text-xs font-semibold capitalize ${
            isActive ? "text-emerald-700 dark:text-emerald-300" : "text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50"
          }`}
        >
          {statusLabel}
        </span>
        {shortcutHint && (
          <kbd className="rounded border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 dark:bg-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">
            {shortcutHint}
          </kbd>
        )}
      </div>
    </button>
  );
}

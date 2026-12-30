import React from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

export interface Tab {
  path: string;
  labelKey: string;
  defaultLabel?: string;
  icon: React.ElementType;
}

interface TabBarProps {
  tabs: Tab[];
  currentPath: string;
  /** When true the active tab is matched by prefix (e.g. /parent/fees/pay matches /parent/fees). */
  prefixMatch?: boolean;
  onNavigate?: () => void;
}

/**
 * Shared bottom navigation bar for mobile-first layouts (Teacher, Parent).
 * Capped at <= 5 items to keep tap targets roomy and single-line on phones.
 */
export default function TabBar({ tabs, currentPath, prefixMatch = false, onNavigate }: TabBarProps) {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t("common.primary_navigation", { defaultValue: "Primary" })}
      className="fixed bottom-0 left-0 right-0 z-50 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex h-16 items-center justify-around px-1">
        {tabs.map((tab) => {
          const active = prefixMatch
            ? currentPath === tab.path || currentPath.startsWith(tab.path + "/")
            : currentPath === tab.path;
          const label = tab.defaultLabel
            ? t(tab.labelKey, { defaultValue: tab.defaultLabel })
            : t(tab.labelKey);
          return (
            <NavLink
              key={tab.path}
              to={tab.path}
              aria-current={active ? "page" : undefined}
              className={({ isActive }) =>
                `flex min-w-[52px] min-h-[44px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 ${
                  isActive || active
                    ? "bg-brand-800/10 text-brand-800 font-semibold"
                    : "text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50"
                }`
              }
              end={!prefixMatch}
              onClick={onNavigate}
            >
              <tab.icon aria-hidden="true" className="w-5 h-5 stroke-[1.75]" />
              <span className="max-w-[4.75rem] truncate">{label}</span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
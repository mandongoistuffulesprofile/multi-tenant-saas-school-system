import React from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

export interface Tab {
  path: string;
  labelKey: string;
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
 * TeacherLayout and ParentLayout both render this identical shell — keep it
 * here so a visual fix lands in one place.
 */
export default function TabBar({ tabs, currentPath, prefixMatch = false, onNavigate }: TabBarProps) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("common.primary_navigation", { defaultValue: "Primary" })}
      className="fixed bottom-0 left-0 right-0 z-50 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]">
      <div className="flex h-16 items-center justify-around px-1">
        {tabs.map((tab) => {
          const active = prefixMatch
            ? currentPath === tab.path || currentPath.startsWith(tab.path + "/")
            : currentPath === tab.path;
          return (
            <NavLink
              key={tab.path}
              to={tab.path}
              // NavLink sets aria-current="page" from its own matching, but this
              // component also supports prefix matching for nested routes, so the
              // semantic is set explicitly to keep the two in agreement.
              aria-current={active ? "page" : undefined}
              className={({ isActive }) =>
                `flex min-w-[44px] flex-col items-center gap-1 rounded-xl p-2 text-xs font-medium transition motion-reduce:transition-none ${
                  isActive || active
                    ? "bg-brand-800/10 text-brand-800"
                    : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                }`
              }
              end={!prefixMatch}
              onClick={onNavigate}
            >
              <tab.icon aria-hidden="true" className="w-5 h-5 stroke-[1.5]" />
              <span className="max-w-[4.5rem] truncate">{t(tab.labelKey)}</span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
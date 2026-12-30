import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { api } from "../../lib/api";
import { isPlatformInternalTenant } from "../../lib/platform";
import type { Tenant } from "../../lib/types";

export interface QuickJumpNavItem {
  path: string;
  labelKey: string;
  icon: React.ElementType;
}

interface PlatformQuickJumpProps {
  items: QuickJumpNavItem[];
  onClose: () => void;
}

export default function PlatformQuickJump({ items, onClose }: PlatformQuickJumpProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [schools, setSchools] = useState<Tenant[]>([]);

  useEffect(() => {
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
  }, []);

  const q = query.trim().toLowerCase();
  const navHits = items.filter(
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

  const go = (dest: string) => {
    onClose();
    navigate(dest);
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950 dark:bg-slate-950/50 backdrop-blur-sm flex items-start justify-center pt-24 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Platform quick jump"
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 px-4">
          <Search className="h-4 w-4 text-slate-400 dark:text-slate-400 shrink-0" aria-hidden="true" />
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a console page or school…"
            className="w-full py-3 text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50 placeholder:text-slate-400 dark:text-slate-400 outline-none"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const dest =
                  schoolHits[0] && q
                    ? `/platform/tenants/${schoolHits[0].tenant_id}`
                    : navHits[0]?.path;
                if (dest) go(dest);
              }
            }}
          />
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-sm">
          {navHits.length === 0 && schoolHits.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">No matches</p>
          ) : (
            <>
              {schoolHits.slice(0, 5).map((school) => (
                <div
                  key={school.tenant_id}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50 dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() => go(`/platform/tenants/${school.tenant_id}`)}
                    className="text-left min-w-0 flex-1"
                  >
                    <span className="font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 block truncate">
                      {school.school_name}
                    </span>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate block">
                      {school.subdomain || school.county || "School"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => go(`/platform/tenants/${school.tenant_id}/setup`)}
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
                  onClick={() => go(item.path)}
                  className="w-full text-left px-4 py-2.5 hover:bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2.5 text-slate-900 dark:text-slate-100 dark:text-slate-50 font-medium">
                    <item.icon className="h-4 w-4 text-slate-400 dark:text-slate-400" aria-hidden="true" />
                    {t(item.labelKey)}
                  </span>
                  <span className="text-xs font-mono text-slate-400 dark:text-slate-400">{item.path}</span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

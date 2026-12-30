import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Building2, Calendar, Check, ChevronDown, Search } from "lucide-react";
import { api } from "../../lib/api";
import { useAuthStore } from "../../lib/authStore";
import { toast } from "../../lib/toast";
import { getActiveTenantSubdomain } from "../../utils/tenantResolver";

export interface ActiveTermSummary {
  term_id: string;
  term_label: string;
  term_number?: number;
  start_date?: string;
  end_date?: string;
  is_current?: boolean;
}

export interface TenantMembership {
  tenant_id: string;
  school_name: string;
  subdomain: string;
  role: string;
  roles?: string[];
  status: string;
  county?: string | null;
  school_type?: string | null;
  onboarding_status?: string | null;
  learner_count?: number;
  active_year?: string | null;
  active_term?: ActiveTermSummary | null;
  class_group_count?: number;
  fee_structure_count?: number;
  curriculum_pinned?: boolean;
}

export function formatTermDates(term?: ActiveTermSummary | null): string {
  if (!term?.start_date || !term?.end_date) return "";
  const fmt = (iso: string) => {
    const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-KE", { day: "2-digit", month: "short", timeZone: "UTC" });
  };
  return `${fmt(term.start_date)} – ${fmt(term.end_date)}`;
}

function routeForRoles(roleList: string[]): string {
  if (roleList.includes("SAAS_ADMIN") || roleList.includes("SUPER_ADMIN")) {
    return "/platform/operations";
  }
  if (roleList.includes("TEACHER") && !roleList.some((r) => ["SCHOOL_ADMIN", "ADMIN", "HEAD", "BURSAR"].includes(r))) {
    return "/teacher/classes";
  }
  if (roleList.includes("PARENT") || roleList.includes("GUARDIAN")) {
    return "/parent";
  }
  return "/dashboard";
}

interface TenantSwitcherProps {
  compact?: boolean;
  onSwitched?: (membership: TenantMembership) => void;
}

export default function TenantSwitcher({ compact = false, onSwitched }: TenantSwitcherProps) {
  const { tenantId, setAuth } = useAuthStore();
  // A school address belongs to one school only: show the school name, never
  // a switcher to other schools.
  const hostedSchool = getActiveTenantSubdomain();
  const navigate = useNavigate();
  const [memberships, setMemberships] = useState<TenantMembership[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    api
      .get("/me/memberships")
      .then((res) => {
        if (!alive) return;
        const list = Array.isArray(res.data) ? res.data : (res.data?.memberships ?? []);
        setMemberships(list);
      })
      .catch(() => {
        if (alive) setMemberships([]);
      });
    return () => {
      alive = false;
    };
  }, [tenantId]);

  const activeSchool = useMemo(
    () => memberships.find((m) => m.tenant_id === tenantId) ?? memberships[0] ?? null,
    [memberships, tenantId],
  );

  const canSwitch = !hostedSchool && memberships.length > 1;

  const switchTo = async (school: TenantMembership) => {
    if (switchingId) return;
    if (school.tenant_id === tenantId) {
      setOpen(false);
      return;
    }
    setSwitchingId(school.tenant_id);
    try {
      const { data } = await api.post("/auth/tenant/switch", { tenant_id: school.tenant_id });
      const pair = data?.token_pair;
      if (!pair?.access_token) throw new Error("Missing token pair");
      const nextRoles: string[] = Array.isArray(data.roles) ? data.roles : school.roles || [school.role];
      setAuth(pair.access_token, pair.refresh_token, data.user_id, data.tenant_id, nextRoles);
      setOpen(false);
      setQuery("");
      const termMsg = school.active_term?.term_label || "No active term";
      toast(`Switched to ${school.school_name} · ${termMsg}`, { type: "success" });
      onSwitched?.(school);
      // If user lands on a workspace route not matching new roles, navigate safely
      const currentPath = window.location.pathname;
      if (currentPath === "/select-school") {
        navigate(routeForRoles(nextRoles), { replace: true });
      }
    } catch (err: any) {
      toast(err?.response?.data?.message || "Failed to switch school workspace", { type: "error" });
    } finally {
      setSwitchingId(null);
    }
  };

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
    const t = setTimeout(() => searchInputRef.current?.focus(), 20);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Global quick switching shortcuts:
  // Cmd+Shift+S / Ctrl+Shift+S opens the switcher; Alt+1..9 switches directly.
  useEffect(() => {
    if (hostedSchool) return;
    const onShortcut = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inEditable =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        if (memberships.length > 0) {
          e.preventDefault();
          setOpen((v) => !v);
        }
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && !inEditable) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < 9 && memberships[idx] && memberships.length > 1) {
          e.preventDefault();
          void switchTo(memberships[idx]);
        }
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberships, tenantId, switchingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return memberships;
    return memberships.filter(
      (m) =>
        m.school_name.toLowerCase().includes(q) ||
        m.subdomain.toLowerCase().includes(q) ||
        (m.county || "").toLowerCase().includes(q) ||
        (m.active_term?.term_label || "").toLowerCase().includes(q),
    );
  }, [memberships, query]);

  const schoolLabel = activeSchool?.school_name || (tenantId ? `${tenantId.slice(0, 8)}…` : "School Workspace");
  const activeTermLabel = activeSchool?.active_term?.term_label || null;
  const activeTermWindow = formatTermDates(activeSchool?.active_term);

  if (hostedSchool) {
    return (
      <div
        className={`inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-left whitespace-nowrap shrink-0 ${
          compact ? "max-w-[240px]" : "max-w-[380px]"
        }`}
        title={
          activeTermWindow
            ? `${schoolLabel} · ${activeTermLabel} (${activeTermWindow})`
            : schoolLabel
        }
      >
        <Building2 className="h-3.5 w-3.5 text-brand-800 shrink-0" aria-hidden="true" />
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate max-w-[170px]">{schoolLabel}</span>
        {activeTermLabel ? (
          <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 shrink-0">
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">·</span>
            <span className="font-medium text-emerald-700 dark:text-emerald-300">{activeTermLabel}</span>
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          canSwitch
            ? `Switch school workspace (⌘⇧S or Alt+1–${Math.min(memberships.length, 9)})`
            : activeTermWindow
              ? `${schoolLabel} · ${activeTermLabel} (${activeTermWindow})`
              : schoolLabel
        }
        className={`inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-left transition-colors hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 hover:bg-slate-50 dark:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 whitespace-nowrap shrink-0 ${
          compact ? "max-w-[240px]" : "max-w-[380px]"
        }`}
      >
        <Building2 className="h-3.5 w-3.5 text-brand-800 shrink-0" aria-hidden="true" />
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate max-w-[170px]">{schoolLabel}</span>
        {activeTermLabel ? (
          <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 shrink-0">
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">·</span>
            <span className="font-medium text-emerald-700 dark:text-emerald-300">{activeTermLabel}</span>
          </span>
        ) : activeSchool ? (
          <span className="hidden sm:inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300 shrink-0">
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">·</span>
            <span>No active term</span>
          </span>
        ) : null}
        {canSwitch && <ChevronDown className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="School workspace switcher"
          className="absolute left-0 top-full z-50 mt-1.5 w-[340px] sm:w-[390px] rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-xl overflow-hidden"
        >
          <div className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {canSwitch ? "Switch school workspace" : "Active school context"}
              </p>
              {activeSchool?.active_term ? (
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5 tabular-nums">
                  {activeSchool.active_term.term_label}
                  {activeTermWindow ? ` · ${activeTermWindow}` : ""}
                </p>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">Active term not configured yet</p>
              )}
            </div>
            {canSwitch && (
              <kbd className="rounded border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                ⌘⇧S
              </kbd>
            )}
          </div>

          {memberships.length > 2 && (
            <div className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600 px-3 py-2 flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-slate-400 dark:text-slate-400 shrink-0" aria-hidden="true" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter schools or active term…"
                className="w-full text-xs text-slate-900 dark:text-slate-100 dark:text-slate-50 placeholder:text-slate-400 dark:text-slate-400 outline-none"
              />
            </div>
          )}

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <div className="px-3.5 py-4 text-xs text-slate-500 dark:text-slate-400">No matching schools found.</div>
            ) : (
              filtered.map((school) => {
                const indexInAll = memberships.findIndex((m) => m.tenant_id === school.tenant_id);
                const isCurrent = school.tenant_id === tenantId;
                const termWindow = formatTermDates(school.active_term);
                return (
                  <button
                    key={school.tenant_id}
                    type="button"
                    role="menuitem"
                    disabled={switchingId !== null}
                    onClick={() => switchTo(school)}
                    className={`w-full px-3.5 py-2.5 text-left transition-colors flex items-start justify-between gap-3 focus-visible:outline-none focus-visible:bg-slate-50 dark:bg-slate-900 ${
                      isCurrent ? "bg-brand-50/60" : "hover:bg-slate-50 dark:bg-slate-900"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate">
                          {school.school_name}
                        </span>
                        {isCurrent && (
                          <Check className="h-3.5 w-3.5 text-brand-800 shrink-0" aria-label="Active workspace" />
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5 truncate tabular-nums">
                        {school.subdomain}
                        {school.county ? ` · ${school.county}` : ""}
                        {` · ${school.role}`}
                        {typeof school.learner_count === "number" ? ` · ${school.learner_count} learners` : ""}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5 text-xs">
                        <Calendar className="h-3 w-3 text-slate-400 dark:text-slate-400 shrink-0" aria-hidden="true" />
                        {school.active_term ? (
                          <span className="text-emerald-700 dark:text-emerald-300 font-medium tabular-nums">
                            {school.active_term.term_label}
                            {termWindow ? (
                              <span className="text-slate-500 dark:text-slate-400 font-normal"> · {termWindow}</span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-300 font-medium">No active term set</span>
                        )}
                      </div>
                    </div>
                    {canSwitch && indexInAll >= 0 && indexInAll < 9 && (
                      <kbd className="mt-0.5 shrink-0 rounded border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">
                        Alt+{indexInAll + 1}
                      </kbd>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
            <Link
              to="/select-school"
              onClick={() => setOpen(false)}
              className="font-medium text-brand-800 hover:underline whitespace-nowrap"
            >
              All assigned schools
            </Link>
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">{memberships.length} workspace(s)</span>
          </div>
        </div>
      )}
    </div>
  );
}

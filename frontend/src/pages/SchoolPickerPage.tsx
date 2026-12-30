import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Calendar, Search } from "lucide-react";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import { toast } from "../lib/toast";
import RoleCard from "../components/atoms/RoleCard";
import { formatTermDates, type TenantMembership } from "../components/molecules/TenantSwitcher";

type FilterMode = "all" | "active_term" | "needs_setup";

function defaultRouteFor(roles: string[]): string {
  if (roles.includes("SAAS_ADMIN") || roles.includes("SUPER_ADMIN")) {
    return "/platform/operations";
  }
  if (roles.includes("TEACHER") && !roles.some((r) => ["SCHOOL_ADMIN", "ADMIN", "HEAD", "BURSAR"].includes(r))) {
    return "/teacher/classes";
  }
  if (roles.includes("PARENT") || roles.includes("GUARDIAN")) {
    return "/parent";
  }
  return "/dashboard";
}

export default function SchoolPickerPage() {
  const [schools, setSchools] = useState<TenantMembership[]>([]);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tenantId, roles, setAuth } = useAuthStore();

  useEffect(() => {
    let alive = true;
    api
      .get("/me/memberships")
      .then((response) => {
        if (!alive) return;
        const data = response.data;
        const list: TenantMembership[] = Array.isArray(data) ? data : (data?.memberships ?? []);
        setSchools(list);
      })
      .catch(() => {
        if (alive) setSchools([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSelect = async (school: TenantMembership) => {
    setSwitching(school.tenant_id);
    try {
      const { data } = await api.post("/auth/tenant/switch", { tenant_id: school.tenant_id });
      const pair = data?.token_pair;
      if (!pair?.access_token) throw new Error("missing token pair");

      const nextRoles: string[] = Array.isArray(data.roles) ? data.roles : school.roles || [school.role];
      setAuth(
        pair.access_token,
        pair.refresh_token,
        data.user_id,
        data.tenant_id,
        nextRoles,
      );
      const termLabel = school.active_term?.term_label || "No active term";
      toast(`Workspace active: ${school.school_name} · ${termLabel}`, { type: "success" });
      navigate(defaultRouteFor(nextRoles), { replace: true });
    } catch (err: any) {
      toast(
        err?.response?.data?.message || t("errors.network_error"),
        { type: "error", title: t("error") },
      );
    } finally {
      setSwitching(null);
    }
  };

  // Number-key quick switching (1–9) when not typing in search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < 9 && schools[idx] && !switching) {
        e.preventDefault();
        void handleSelect(schools[idx]);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schools, switching]);

  const activeSchool = useMemo(
    () => schools.find((s) => s.tenant_id === tenantId) ?? null,
    [schools, tenantId],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return schools.filter((s) => {
      if (filter === "active_term" && !s.active_term) return false;
      if (filter === "needs_setup" && s.active_term && s.onboarding_status === "HANDED_OFF") return false;
      if (!q) return true;
      return (
        (s.school_name || "").toLowerCase().includes(q) ||
        (s.subdomain || "").toLowerCase().includes(q) ||
        (s.county || "").toLowerCase().includes(q) ||
        (s.active_term?.term_label || "").toLowerCase().includes(q)
      );
    });
  }, [schools, query, filter]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-2xl space-y-3">
          <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-700 animate-pulse" />
          <div className="h-24 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 animate-pulse" />
          <div className="h-24 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            {tenantId && (
              <Link
                to={defaultRouteFor(roles)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-800 hover:underline mb-2"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to current workspace
              </Link>
            )}
            <h1 className="text-display font-display text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {t("auth.select_school", { defaultValue: "Switch school workspace" })}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">
              Choose a school to open its records, active term calendar, and fee ledger. Press{" "}
              <kbd className="rounded border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                1
              </kbd>
              –
              <kbd className="rounded border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                {Math.max(1, Math.min(schools.length, 9))}
              </kbd>{" "}
              for instant switching.
            </p>
          </div>
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">
            {schools.length} assigned school{schools.length === 1 ? "" : "s"}
          </span>
        </div>

        {activeSchool && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Currently active session</p>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 mt-0.5 truncate">
                {activeSchool.school_name}
                <span className="text-slate-400 dark:text-slate-400 font-normal"> · </span>
                <span className="text-xs font-mono text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{activeSchool.subdomain}</span>
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs tabular-nums">
              <Calendar className="h-4 w-4 text-slate-400 dark:text-slate-400 shrink-0" aria-hidden="true" />
              {activeSchool.active_term ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-300">
                  {activeSchool.active_term.term_label}
                  {formatTermDates(activeSchool.active_term)
                    ? ` · ${formatTermDates(activeSchool.active_term)}`
                    : ""}
                </span>
              ) : (
                <span className="font-medium text-amber-700 dark:text-amber-300">No active term configured</span>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search school name, subdomain, county, or term…"
              className="input-field pl-9 py-2 text-sm"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200 dark:bg-slate-700/70 rounded-lg">
            {(
              [
                { id: "all", label: "All schools" },
                { id: "active_term", label: "Active term" },
                { id: "needs_setup", label: "Needs setup" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 dark:text-slate-50 shadow-xs"
                    : "text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {filtered.map((school) => {
            const idx = schools.findIndex((s) => s.tenant_id === school.tenant_id);
            return (
              <RoleCard
                key={school.tenant_id}
                schoolName={school.school_name}
                subdomain={school.subdomain}
                county={school.county}
                schoolType={school.school_type}
                role={school.role}
                status={school.status}
                learnerCount={school.learner_count}
                activeTermLabel={school.active_term?.term_label || null}
                activeTermWindow={formatTermDates(school.active_term)}
                isCurrent={school.tenant_id === tenantId}
                shortcutHint={idx >= 0 && idx < 9 ? `Press ${idx + 1}` : undefined}
                disabled={switching !== null}
                onClick={() => handleSelect(school)}
              />
            );
          })}

          {filtered.length === 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-8 text-center space-y-2">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {schools.length === 0 ? t("no_tenants", { defaultValue: "No school workspaces assigned." }) : "No schools match your filter."}
              </p>
              {schools.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                  className="text-xs font-medium text-brand-800 hover:underline"
                >
                  Clear filters
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import type { Plan, Subscription, Tenant } from "./types";

const PLATFORM_INTERNAL_SUBDOMAINS = new Set(["platform-ops", "platform"]);
const PLATFORM_INTERNAL_IDS = new Set(["00000000-0000-0000-0000-000000000001"]);

/** True for the platform's own internal operations tenant (never a school). */
export function isPlatformInternalTenant(
  tenant: Pick<Tenant, "tenant_id" | "subdomain" | "is_platform_internal"> | null | undefined,
): boolean {
  if (!tenant) return false;
  if (tenant.is_platform_internal) return true;
  if (tenant.tenant_id && PLATFORM_INTERNAL_IDS.has(tenant.tenant_id)) return true;
  const sub = String(tenant.subdomain ?? "").trim().toLowerCase();
  return PLATFORM_INTERNAL_SUBDOMAINS.has(sub);
}

/**
 * Safely parses numeric values that may arrive as JSON strings from
 * shopspring/decimal (e.g. "45000.00" -> 45000), preventing string concatenation
 * bugs like `0 + "45000" === "045000"`.
 */
export function parseMoney(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const cleaned = value.replace(/[,\s]/g, "").trim();
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** Formats a KES amount without decimal noise for whole shillings (e.g. "KES 45,000"). */
export function formatKESCompact(value: unknown): string {
  const n = parseMoney(value);
  const hasCents = Math.abs(n % 1) > 0.001;
  return `KES ${n.toLocaleString("en-KE", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

/** Sums termly recurring revenue across active/non-cancelled subscriptions using live plan prices. */
export function sumTermlyRevenue(
  subs: Subscription[],
  plans: Plan[],
  internalTenantIds?: Set<string>,
): number {
  return subs.reduce((sum, sub) => {
    if (sub.status === "CANCELLED") return sum;
    if (internalTenantIds?.has(sub.tenant_id)) return sum;
    const plan = plans.find((p) => p.plan_id === sub.plan_id);
    return sum + parseMoney(plan?.price_termly);
  }, 0);
}

/** Formats ISO timestamps into concise human dates (e.g. "1 Jan 2024"). */
export function formatShortDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Formats ISO timestamps into concise date + time strings. */
export function formatShortDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface OnboardingProgressInfo {
  label: string;
  done: number;
  total: number;
  percent: number;
  variant: "success" | "info" | "warning" | "default";
}

const STEP_ORDER: Record<string, { index: number; label: string }> = {
  PROFILE: { index: 1, label: "Profile" },
  CALENDAR: { index: 2, label: "Calendar & terms" },
  STRUCTURE: { index: 3, label: "Curriculum & streams" },
  FINANCE: { index: 4, label: "Fee baseline" },
  SEEDS: { index: 5, label: "Staff & learners" },
  HANDOFF: { index: 6, label: "Review & handoff" },
  REVIEW: { index: 6, label: "Review & handoff" },
  HANDED_OFF: { index: 6, label: "Handed off" },
  DONE: { index: 6, label: "Complete" },
};

/** Converts raw onboarding status/step enums into a progress bar model. */
export function describeOnboardingProgress(
  status?: string | null,
  step?: string | null,
): OnboardingProgressInfo {
  const st = String(status ?? "").toUpperCase();
  const sp = String(step ?? "").toUpperCase();
  const total = 6;

  if (st === "HANDED_OFF" || st === "COMPLETED" || st === "COMPLETE" || sp === "DONE" || sp === "HANDED_OFF") {
    return { label: "Complete", done: total, total, percent: 100, variant: "success" };
  }
  if (st === "READY_FOR_HANDOFF") {
    return { label: "Ready for handoff", done: 5, total, percent: 83, variant: "info" };
  }
  if (st === "IN_PROGRESS") {
    const info = STEP_ORDER[sp];
    const done = info ? Math.max(1, info.index) : 1;
    return {
      label: info ? `${done}/${total} · ${info.label}` : "In progress",
      done,
      total,
      percent: Math.round((done / total) * 100),
      variant: "warning",
    };
  }
  return { label: "Not started", done: 0, total, percent: 0, variant: "default" };
}

/** Human label for school_type values. */
export function schoolTypeLabel(schoolType?: string | null): string {
  const st = String(schoolType ?? "").toUpperCase();
  if (st === "PUBLIC") return "Public";
  if (st === "SNE") return "Special Needs";
  if (st === "PRIVATE") return "Private";
  return schoolType ? schoolType.charAt(0) + schoolType.slice(1).toLowerCase() : "—";
}

export type BadgeTone = "default" | "success" | "info" | "warning" | "danger";

export function platformStatusTone(status?: string | null): BadgeTone {
  const s = String(status ?? "").toUpperCase();
  if (["ACTIVE", "PUBLISHED", "HEALTHY", "RESOLVED", "COMPLETE", "COMPLETED", "HANDED_OFF", "OK"].includes(s)) {
    return "success";
  }
  if (["GRACE_PERIOD", "PAST_DUE", "DEGRADED", "PENDING", "IN_PROGRESS", "DRAFT"].includes(s)) {
    return "warning";
  }
  if (["SUSPENDED", "DOWN", "FAILED", "ERROR"].includes(s)) {
    return "danger";
  }
  if (["READY_FOR_HANDOFF"].includes(s)) {
    return "info";
  }
  return "default";
}

export function platformStatusLabel(status?: string | null): string {
  const s = String(status ?? "").trim().toUpperCase();
  const labels: Record<string, string> = {
    ACTIVE: "Active",
    GRACE_PERIOD: "Grace period",
    SUSPENDED: "Suspended",
    PAST_DUE: "Past due",
    CANCELLED: "Cancelled",
    ARCHIVED: "Archived",
    PUBLISHED: "Published",
    DRAFT: "Draft",
    HEALTHY: "Healthy",
    DEGRADED: "Degraded",
    DOWN: "Down",
    UNCONFIGURED: "Not configured",
    PENDING: "Pending",
    RESOLVED: "Resolved",
    CLOSED: "Closed",
  };
  if (labels[s]) return labels[s];
  if (!s) return "—";
  return s.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

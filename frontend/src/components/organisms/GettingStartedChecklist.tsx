import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Circle, PartyPopper } from "lucide-react";
import { api } from "../../lib/api";

/**
 * Getting-started checklist for a newly onboarded school.
 *
 * This is deliberately *not* the setup wizard: `TenantSetupPage` already owns
 * first-run configuration as a six-step stepper with per-step saves. A school
 * leaves that wizard configured but empty, and the work that makes the system
 * useful — learners, fee structures, staff, M-Pesa, attendance — happens
 * afterwards, in the dashboard.
 *
 * Completion is server-derived, not a manual tick: each step is "done" when the
 * school actually has the data (learners enrolled, fee structures defined,
 * staff invited, a payment channel connected, a register taken). The checks are
 * read-only list calls, so the card always reflects real state and needs no
 * localStorage. Action links stay visible for every step so you can move back
 * and forth, not just forward.
 */

export interface ChecklistItem {
  id: string;
  label: string;
  description?: string;
  href: string;
  actionLabel?: string;
}

export const DEFAULT_ONBOARDING_ITEMS: ChecklistItem[] = [
  {
    id: "learners",
    label: "Add your learners",
    description: "Import a class list or enrol the first learners by hand.",
    href: "/learners",
    actionLabel: "Open learners",
  },
  {
    id: "fees",
    label: "Set up fee structures",
    description: "Assign per-term amounts so invoices and balances mean something.",
    href: "/finance/fee-structures",
    actionLabel: "Set fees",
  },
  {
    id: "staff",
    label: "Invite your staff",
    description: "Teachers need accounts before they can mark attendance or grades.",
    href: "/staff",
    actionLabel: "Invite staff",
  },
  {
    id: "mpesa",
    label: "Connect M-Pesa",
    description: "Link Daraja so parent payments reconcile instead of being typed in.",
    href: "/integrations",
    actionLabel: "Connect",
  },
  {
    id: "attendance",
    label: "Take the first register",
    description: "One register proves the timetable and streams are set correctly.",
    href: "/attendance",
    actionLabel: "Open attendance",
  },
];

/** True when a list endpoint returns at least one row. */
async function hasAny(path: string): Promise<boolean> {
  try {
    const { data } = await api.get(path);
    if (Array.isArray(data)) return data.length > 0;
    return Boolean(data);
  } catch {
    // A 403 (role not allowed) or offline read simply means "not done yet".
    return false;
  }
}

/** Server-backed completion checks, keyed by checklist item id. */
export const DEFAULT_CHECKS: Record<string, () => Promise<boolean>> = {
  learners: () => hasAny("/learners"),
  fees: () => hasAny("/finance/fee-structures"),
  staff: () => hasAny("/staff"),
  mpesa: () => hasAny("/school/integrations/channels"),
  attendance: () => hasAny("/attendance/registers"),
};

interface SettingStartedProps {
  items?: ChecklistItem[];
  /** Override the completion check per item id. Defaults to real data checks. */
  checks?: Record<string, () => Promise<boolean>>;
  /** Retained for call-site compatibility; completion is server-derived now. */
  storageKey?: string;
  title?: string;
  className?: string;
}

export default function GettingStartedChecklist({
  items = DEFAULT_ONBOARDING_ITEMS,
  checks = DEFAULT_CHECKS,
  title = "Getting started",
  className = "",
}: SettingStartedProps) {
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  // Re-run the checks whenever the item set or checks change (e.g. tenant switch).
  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all(
      items.map(async (item) => {
        const check = checks[item.id];
        const ok = check ? await check().catch(() => false) : false;
        return [item.id, ok] as const;
      }),
    ).then((pairs) => {
      if (!alive) return;
      setDone(Object.fromEntries(pairs));
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [items, checks]);

  const total = items.length;
  const completed = useMemo(
    () => items.filter((item) => done[item.id]).length,
    [items, done],
  );
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const allDone = total > 0 && completed === total;

  if (!total) return null;

  return (
    <section
      aria-labelledby="getting-started-heading"
      aria-busy={loading}
      className={`card p-5 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="getting-started-heading" className="text-heading">
            {title}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {allDone
              ? "Every step is done. The school is ready for a full term."
              : "Five things that turn a configured school into a working one."}
          </p>
        </div>
        <div className="text-right" aria-live="polite" aria-atomic="true">
          {allDone ? (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
              <PartyPopper aria-hidden="true" className="h-3.5 w-3.5" />
              All set — nothing left to do
            </p>
          ) : (
            <p className="text-xs font-medium text-slate-500 tabular-nums">
              {loading ? "Checking…" : `${completed} of ${total} done`}
            </p>
          )}
        </div>
      </div>

      <div
        className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-label="Onboarding progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
        aria-valuetext={`${completed} of ${total} steps done`}
      >
        <div
          className="h-full rounded-full bg-success transition-[width] duration-500 ease-out motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>

      <ul className="mt-4 divide-y divide-slate-100">
        {items.map((item) => {
          const isDone = Boolean(done[item.id]);
          return (
            <li key={item.id} className="flex items-start gap-3 py-3">
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center"
              >
                {isDone ? (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-success text-white">
                    <Check className="h-3 w-3 stroke-[3]" />
                  </span>
                ) : (
                  <Circle className="h-5 w-5 text-slate-300" />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <Link
                  to={item.href}
                  className="block text-left text-sm font-medium text-slate-900 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
                >
                  <span className={isDone ? "line-through decoration-slate-400 text-slate-500" : ""}>
                    {item.label}
                  </span>
                </Link>
                {item.description && !isDone && (
                  <p className="mt-0.5 text-xs text-slate-500">{item.description}</p>
                )}
              </div>

              {/* Always visible so you can move back and forth, not only forward. */}
              <Link
                to={item.href}
                className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded text-xs font-medium text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
              >
                {isDone ? "Revisit" : item.actionLabel ?? "Open"}
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
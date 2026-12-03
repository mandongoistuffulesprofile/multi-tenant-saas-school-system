import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Circle, PartyPopper } from "lucide-react";

/**
 * Getting-started checklist for a newly onboarded school.
 *
 * This is deliberately *not* the setup wizard: `TenantSetupPage` already owns
 * first-run configuration as a six-step stepper with per-step saves. A school
 * leaves that wizard configured but empty, and the work that makes the system
 * useful — learners, fee structures, staff, M-Pesa — happens afterwards, in the
 * dashboard. One stepper and one checklist, in that order, is the onboarding.
 *
 * Progress is complete-by-action: marking a step done records that the operator
 * did it, and the box is the affordance, not a claim about server state. The
 * list lives in localStorage per tenant, so it is per-browser, not per-account
 * (there is no server endpoint for onboarding progress yet — see the notes).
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

interface SettingStartedProps {
  items?: ChecklistItem[];
  /** Namespace the saved progress, usually per tenant. */
  storageKey: string;
  title?: string;
  className?: string;
}

function readDone(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export default function GettingStartedChecklist({
  items = DEFAULT_ONBOARDING_ITEMS,
  storageKey,
  title = "Getting started",
  className = "",
}: SettingStartedProps) {
  const [done, setDone] = useState<string[]>(() => readDone(storageKey));

  // Re-read when the tenant changes: one school's ticks must not follow you into
  // another school's console.
  useEffect(() => {
    setDone(readDone(storageKey));
  }, [storageKey]);

  // Two tabs open on the same console stay in agreement.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey) setDone(readDone(storageKey));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  const persist = useCallback(
    (next: string[]) => {
      setDone(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* private mode: the card still works for this session */
      }
    },
    [storageKey],
  );

  const toggle = useCallback(
    (id: string) => {
      persist(done.includes(id) ? done.filter((x) => x !== id) : [...done, id]);
    },
    [done, persist],
  );

  const total = items.length;
  const completed = useMemo(
    () => items.filter((item) => done.includes(item.id)).length,
    [items, done],
  );
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const allDone = total > 0 && completed === total;

  // Focus moves into the card the first time everything is ticked, so the
  // celebration is announced rather than silently appearing below the fold.
  const celebrationRef = useRef<HTMLParagraphElement>(null);
  const wasAllDone = useRef(allDone);
  useEffect(() => {
    if (allDone && !wasAllDone.current) celebrationRef.current?.focus();
    wasAllDone.current = allDone;
  }, [allDone]);

  if (!total) return null;

  return (
    <section aria-labelledby="getting-started-heading" className={`card p-5 ${className}`}>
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
            <p
              ref={celebrationRef}
              tabIndex={-1}
              className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
            >
              <PartyPopper aria-hidden="true" className="h-3.5 w-3.5" />
              All set — nothing left to do
            </p>
          ) : (
            <p className="text-xs font-medium text-slate-500 tabular-nums">
              {completed} of {total} done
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
          const isDone = done.includes(item.id);
          return (
            <li key={item.id} className="flex items-start gap-3 py-3">
              <button
                type="button"
                onClick={() => toggle(item.id)}
                aria-pressed={isDone}
                aria-label={isDone ? `Mark "${item.label}" as not done` : `Mark "${item.label}" as done`}
                className="mt-0.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 focus-visible:ring-offset-2"
              >
                {isDone ? (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-success text-white">
                    <Check aria-hidden="true" className="h-3 w-3 stroke-[3]" />
                  </span>
                ) : (
                  <Circle aria-hidden="true" className="h-5 w-5 text-slate-300" />
                )}
              </button>

              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  className="block text-left text-sm font-medium text-slate-900 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
                >
                  <span className={isDone ? "line-through decoration-slate-400 text-slate-500" : ""}>
                    {item.label}
                  </span>
                </button>
                {item.description && !isDone && (
                  <p className="mt-0.5 text-xs text-slate-500">{item.description}</p>
                )}
              </div>

              {!isDone && (
                <Link
                  to={item.href}
                  onClick={() => toggle(item.id)}
                  className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded text-xs font-medium text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
                >
                  {item.actionLabel ?? "Open"}
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

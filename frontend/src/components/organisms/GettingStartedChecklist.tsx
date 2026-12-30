import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, ChevronDown, ChevronUp, Circle, PartyPopper } from "lucide-react";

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

interface GettingStartedProps {
  items?: ChecklistItem[];
  storageKey: string;
  title?: string;
  className?: string;
  /** IDs confirmed complete by real server counts rather than manual clicks. */
  autoCompletedIds?: string[];
  /** When true, a step unlocks only after every earlier step is complete. */
  progressive?: boolean;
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
  autoCompletedIds = [],
  progressive = true,
}: GettingStartedProps) {
  const [manualDone, setManualDone] = useState<string[]>(() => readDone(storageKey));
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(`${storageKey}:collapsed`) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    setManualDone(readDone(storageKey));
  }, [storageKey]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey) setManualDone(readDone(storageKey));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  const persist = useCallback(
    (next: string[]) => {
      setManualDone(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* ignore */
      }
    },
    [storageKey],
  );

  const toggle = useCallback(
    (id: string) => {
      persist(manualDone.includes(id) ? manualDone.filter((x) => x !== id) : [...manualDone, id]);
    },
    [manualDone, persist],
  );

  const toggleCollapse = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(`${storageKey}:collapsed`, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const doneSet = useMemo(
    () => new Set([...manualDone, ...autoCompletedIds]),
    [manualDone, autoCompletedIds],
  );

  const total = items.length;
  const completed = useMemo(
    () => items.filter((item) => doneSet.has(item.id)).length,
    [items, doneSet],
  );
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const allDone = total > 0 && completed === total;

  const celebrationRef = useRef<HTMLParagraphElement>(null);
  const wasAllDone = useRef(allDone);
  useEffect(() => {
    if (allDone && !wasAllDone.current) celebrationRef.current?.focus();
    wasAllDone.current = allDone;
  }, [allDone]);

  if (!total) return null;

  return (
    <section aria-labelledby="getting-started-heading" className={`card p-5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="getting-started-heading" className="text-heading">
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            {allDone
              ? "Every setup milestone is complete. The school is ready for full term operations."
              : "Five milestones that turn a configured school into a live campus."}
          </p>
        </div>
        <div className="flex items-center gap-3" aria-live="polite" aria-atomic="true">
          {allDone ? (
            <p
              ref={celebrationRef}
              tabIndex={-1}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
            >
              <PartyPopper aria-hidden="true" className="h-3.5 w-3.5" />
              All set ({completed}/{total})
            </p>
          ) : (
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 tabular-nums">
              {completed} of {total} done
            </p>
          )}
          <button
            type="button"
            onClick={toggleCollapse}
            aria-expanded={!collapsed}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
          >
            {collapsed ? (
              <>
                Show <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </>
            ) : (
              <>
                Hide <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>

      <div
        className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
        role="progressbar"
        aria-label="Onboarding progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
        aria-valuetext={`${completed} of ${total} steps done`}
      >
        <div
          className="h-full rounded-full bg-emerald-600 transition-[width] duration-300 ease-out motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>

      {!collapsed && (
        <ul className="mt-4 divide-y divide-slate-100">
          {items.map((item, index) => {
            const isAuto = autoCompletedIds.includes(item.id);
            const isDone = doneSet.has(item.id);
            const prereqsDone = !progressive || items.slice(0, index).every((prev) => doneSet.has(prev.id));
            const locked = progressive && !isDone && !prereqsDone;
            return (
              <li key={item.id} className="flex items-start gap-3 py-3">
                <button
                  type="button"
                  onClick={() => !isAuto && !locked && toggle(item.id)}
                  disabled={isAuto || locked}
                  aria-pressed={isDone}
                  aria-label={
                    isAuto
                      ? `${item.label} verified from live records`
                      : isDone
                        ? `Mark "${item.label}" as not done`
                        : `Mark "${item.label}" as done`
                  }
                  className="mt-0.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 focus-visible:ring-offset-2 disabled:cursor-default"
                >
                  {isDone ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-700 text-white">
                      <Check aria-hidden="true" className="h-3 w-3 stroke-[3]" />
                    </span>
                  ) : (
                    <Circle aria-hidden="true" className="h-5 w-5 text-slate-500 dark:text-slate-400" />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-sm font-medium ${
                        isDone ? "line-through decoration-slate-400 text-slate-500 dark:text-slate-400" : "text-slate-900 dark:text-slate-100 dark:text-slate-50"
                      }`}
                    >
                      {item.label}
                    </span>
                    {isAuto && (
                      <span className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">Verified</span>
                    )}
                  </div>
                  {item.description && !isDone && (
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{item.description}</p>
                  )}
                  {locked && (
                    <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">Complete the previous step first.</p>
                  )}
                </div>

                {!isDone && !locked && (
                  <Link
                    to={item.href}
                    className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium text-brand-800 hover:bg-brand-800/5 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
                  >
                    {item.actionLabel ?? "Open"}
                    <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

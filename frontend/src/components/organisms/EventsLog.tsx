import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Pause, Play, RefreshCw, Search, Terminal, X } from "lucide-react";
import type { AxiosInstance } from "axios";

/**
 * Analytics events log for monitoring surfaces.
 *
 * Design intent: a dark "terminal" region inside the light institutional shell —
 * deep navy (#0F1F2E) with a bright institutional green for live state. Event
 * names are monospace so `finance.invoice.voided` and `finance.invoice.void` are
 * visually distinct at a glance, which is the point of a log.
 *
 * The row shape is the one the API actually returns for GET /platform/audit
 * (backend/internal/platform/service.go:326). The brief also asked for
 * "device type" and "event value"; neither column exists in `audit_events`, so
 * they are not fabricated here — Source IP and Resource carry that role.
 */

export interface EventRow {
  log_id: string;
  tenant_id?: string;
  tenant_code?: string;
  school_code?: string;
  user_id?: string;
  action: string;
  resource_type?: string;
  resource_id?: string;
  ip_address?: string;
  accessed_at: string;
}

function isAbortError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === "CanceledError" || name === "AbortError";
}

function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } } };
  return e?.response?.data?.message || fallback;
}

type SortKey = "accessed_at" | "action" | "user_id" | "ip_address";
type SortDir = "asc" | "desc";
type Status = "loading" | "ready" | "error";

export interface EventsLogProps {
  /** Page fetcher. `signal` lets a poll abort a slow response. */
  fetchPage: (params: { limit: number; offset: number; signal: AbortSignal }) => Promise<EventRow[]>;
  title?: string;
  subtitle?: string;
  pageSize?: number;
  /** Poll interval while live is on. 0 disables polling. */
  pollMs?: number;
  defaultLive?: boolean;
  className?: string;
}

const COLS: { key: SortKey | "resource"; label: string; sortable: boolean; className: string }[] = [
  { key: "action", label: "Event", sortable: true, className: "min-w-[15rem]" },
  { key: "user_id", label: "Actor", sortable: true, className: "min-w-[10rem]" },
  { key: "resource", label: "Resource", sortable: false, className: "hidden md:table-cell" },
  { key: "ip_address", label: "Source IP", sortable: true, className: "hidden lg:table-cell" },
  { key: "accessed_at", label: "Time", sortable: true, className: "text-right whitespace-nowrap" },
];

/** Colour-code the verb, not the whole string: `create*` green, destructive red. */
function actionTone(action: string) {
  const verb = action.toLowerCase();
  if (/(delete|void|revoke|remove|disable)/.test(verb)) return "text-[#F08C8C]";
  if (/(create|add|publish|approve|login|activate)/.test(verb)) return "text-status-live";
  if (/(update|edit|adjust|patch)/.test(verb)) return "text-[#E0C08A]";
  return "text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50";
}

function relativeTime(iso: string) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function clockTime(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
}

export default function EventsLog({
  fetchPage,
  title = "Events log",
  subtitle = "Live operational events across tenants.",
  pageSize = 25,
  pollMs = 15000,
  defaultLive = true,
  className = "",
}: EventsLogProps) {
  const [rows, setRows] = useState<EventRow[]>([]);
  const [status, setStatus] = useState<Status>("loading");
  const [live, setLive] = useState(defaultLive);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "accessed_at", dir: "desc" });
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const requestSeq = useRef(0);

  /** Replace the first page. Used for initial load, manual refresh and polling. */
  const load = useCallback(
    async (mode: "initial" | "silent") => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      const seq = ++requestSeq.current;

      if (mode === "initial") setStatus("loading");
      try {
        const page = await fetchPage({ limit: pageSize, offset: 0, signal: ac.signal });
        // A slower earlier request must never overwrite a newer one.
        if (seq !== requestSeq.current) return;
        setRows(Array.isArray(page) ? page : []);
        setExhausted(!Array.isArray(page) || page.length < pageSize);
        setStatus("ready");
        setErrorMsg("");
        setLastUpdated(new Date());
      } catch (err: unknown) {
        if (isAbortError(err)) return;
        if (seq !== requestSeq.current) return;
        // A failed poll keeps the last good rows on screen; only a cold failure
        // replaces the table with an error state.
        if (mode === "initial") {
          setStatus("error");
          setErrorMsg(apiErrorMessage(err, "Could not load events."));
        } else {
          setErrorMsg("Live refresh failed — showing the last successful fetch.");
        }
      }
    },
    [fetchPage, pageSize]
  );

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const page = await fetchPage({ limit: pageSize, offset: rows.length, signal: new AbortController().signal });
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.log_id));
        return [...prev, ...(page || []).filter((r) => !seen.has(r.log_id))];
      });
      setExhausted(!page || page.length < pageSize);
    } catch {
      setErrorMsg("Could not load more events.");
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, pageSize, rows.length]);

  useEffect(() => {
    void load("initial");
    return () => abortRef.current?.abort();
  }, [load]);

  // Poll only while the tab is visible: a background tab polling a dashboard
  // every 15s burns the school's data allowance for nothing.
  useEffect(() => {
    if (!live || pollMs <= 0) return;
    const tick = () => {
      if (document.visibilityState === "visible") void load("silent");
    };
    const id = window.setInterval(tick, pollMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [live, pollMs, load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const base = needle
      ? rows.filter((r) =>
          [r.action, r.user_id, r.tenant_code, r.tenant_id, r.resource_type, r.resource_id, r.ip_address]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(needle))
        )
      : rows;

    const dir = sort.dir === "asc" ? 1 : -1;
    return [...base].sort((a, b) => {
      const av = String(a[sort.key] ?? "");
      const bv = String(b[sort.key] ?? "");
      // Timestamps sort by epoch, everything else by locale order.
      const cmp =
        sort.key === "accessed_at"
          ? new Date(av).getTime() - new Date(bv).getTime()
          : av.localeCompare(bv, undefined, { numeric: true });
      return cmp * dir;
    });
  }, [rows, query, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((prev) => ({ key, dir: prev.key === key && prev.dir === "desc" ? "asc" : "desc" }));

  const isFiltered = query.trim().length > 0;

  return (
    <section
      aria-labelledby="events-log-heading"
      className={`overflow-hidden rounded-lg border border-white dark:border-slate-800/10 bg-brand-900 text-slate-200 dark:text-slate-100 dark:text-slate-50 ${className}`}
    >
      {/* ---------- header ---------- */}
      <header className="flex flex-col gap-3 border-b border-white dark:border-slate-800/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Terminal aria-hidden="true" className="h-4 w-4 text-slate-400 dark:text-slate-400" />
          <div>
            <h2 id="events-log-heading" className="text-sm font-semibold text-white">
              {title}
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-400">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* search: filters the loaded window, across every visible field */}
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter events, actors, IPs…"
              aria-label="Filter events"
              className="w-full rounded-md border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 py-1.5 pl-8 pr-8 text-sm text-slate-100 dark:text-slate-50 placeholder:text-slate-500 dark:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900 sm:w-64"
            />
            {isFiltered && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear filter"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 dark:text-slate-400 hover:text-slate-200 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* live toggle: a switch, not a checkbox with a label that lies */}
          <button
            type="button"
            role="switch"
            aria-checked={live}
            aria-label="Live refresh"
            onClick={() => setLive((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:bg-white dark:bg-slate-800/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900 motion-reduce:transition-none"
          >
            {live ? (
              <>
                <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-live opacity-75 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-status-live" />
                </span>
                Live
              </>
            ) : (
              <>
                <Play aria-hidden="true" className="h-3.5 w-3.5" />
                Paused
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void load("initial")}
            disabled={status === "loading"}
            className="inline-flex items-center gap-1.5 rounded-md border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors hover:bg-white dark:bg-slate-800/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900 motion-reduce:transition-none"
          >
            <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${status === "loading" ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </header>

      {/* ---------- status line (polite, so refreshes don't interrupt) ---------- */}
      <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs text-slate-400 dark:text-slate-400">
        <span>
          {isFiltered
            ? `${filtered.length} of ${rows.length} event${rows.length === 1 ? "" : "s"}`
            : `${rows.length} event${rows.length === 1 ? "" : "s"} loaded`}
        </span>
        {lastUpdated && <span>· updated {relativeTime(lastUpdated.toISOString())}</span>}
        {errorMsg && <span className="text-[#E0C08A]">· {errorMsg}</span>}
      </div>

      {/* ---------- body ---------- */}
      {status === "loading" ? (
        <div aria-busy="true" aria-label="Loading events" className="divide-y divide-white/5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3">
              <div className="h-3.5 w-40 animate-pulse rounded bg-white dark:bg-slate-800/10 motion-reduce:animate-none" />
              <div className="hidden h-3.5 w-28 animate-pulse rounded bg-white dark:bg-slate-800/10 sm:block motion-reduce:animate-none" />
              <div className="ml-auto h-3.5 w-24 animate-pulse rounded bg-white dark:bg-slate-800/10 motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      ) : status === "error" ? (
        <div className="px-4 py-10 text-center">
          <p className="text-sm font-medium text-[#F08C8C]">Could not load the events log</p>
          <p className="mx-auto mt-1 max-w-sm text-xs text-slate-400 dark:text-slate-400">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void load("initial")}
            className="mt-3 rounded-md border border-white dark:border-slate-800/15 bg-white dark:bg-slate-800/5 px-3 py-1.5 text-xs font-medium text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live"
          >
            Try again
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <Terminal aria-hidden="true" className="mx-auto h-6 w-6 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50" />
          <p className="mt-2 text-sm font-medium text-slate-200 dark:text-slate-100 dark:text-slate-50">
            {isFiltered ? "No events match this filter" : "No events recorded yet."}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs text-slate-400 dark:text-slate-400">
            {isFiltered
              ? "Clear the filter to see every event in the current window."
              : "Events appear here as tenants sign in and records change. Monitoring starts with the first event."}
          </p>
          {isFiltered && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="mt-3 rounded-md border border-white dark:border-slate-800/15 bg-white dark:bg-slate-800/5 px-3 py-1.5 text-xs font-medium text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live"
            >
              Clear filter
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto sm:block" role="region" aria-label="Events table, scrollable" tabIndex={0}>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                {title}: event, actor, resource, source IP and time. Sortable columns are buttons in their headers.
              </caption>
              <thead className="bg-white dark:bg-slate-800/5 text-[11px] uppercase tracking-wide text-slate-400 dark:text-slate-400">
                <tr>
                  {COLS.map((col) => {
                    const active = col.sortable && sort.key === col.key;
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                        className={`px-4 py-2 font-medium ${col.className}`}
                      >
                        {col.sortable ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(col.key as SortKey)}
                            className="inline-flex items-center gap-1 rounded text-inherit hover:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live"
                          >
                            {col.label}
                            {active ? (
                              sort.dir === "asc" ? (
                                <ArrowUp aria-hidden="true" className="h-3 w-3" />
                              ) : (
                                <ArrowDown aria-hidden="true" className="h-3 w-3" />
                              )
                            ) : null}
                          </button>
                        ) : (
                          col.label
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filtered.map((row, index) => (
                  <tr
                    key={row.log_id}
                    // Alternating rows: 3% white on navy stays readable in bright
                    // sunlight and does not fight the 1px separators.
                    className={`border-t border-white dark:border-slate-800/5 transition-colors hover:bg-white dark:bg-slate-800/[0.06] motion-reduce:transition-none ${
                      index % 2 === 1 ? "bg-white dark:bg-slate-800/[0.03]" : ""
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <span className={`font-mono text-[13px] ${actionTone(row.action)}`}>{row.action}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="block truncate text-slate-200 dark:text-slate-100 dark:text-slate-50">{row.user_id || "—"}</span>
                      {(row.school_code || row.tenant_code) && (
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">{row.school_code || row.tenant_code}</span>
                      )}
                    </td>
                    <td className="hidden px-4 py-2.5 md:table-cell">
                      {row.resource_type ? (
                        <span className="font-mono text-xs text-slate-400 dark:text-slate-400">
                          {row.resource_type}
                          {row.resource_id ? `:${row.resource_id.slice(0, 8)}` : ""}
                        </span>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">—</span>
                      )}
                    </td>
                    <td className="hidden px-4 py-2.5 lg:table-cell">
                      <span className="font-mono text-xs text-slate-400 dark:text-slate-400">{row.ip_address || "—"}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <time dateTime={row.accessed_at} title={row.accessed_at} className="tabular-nums text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                        {clockTime(row.accessed_at)}
                      </time>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: stacked cards, so nothing is hidden behind a scroll guess */}
          <ul className="divide-y divide-white/5 sm:hidden">
            {filtered.map((row) => (
              <li key={row.log_id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <span className={`font-mono text-[13px] ${actionTone(row.action)}`}>{row.action}</span>
                  <time dateTime={row.accessed_at} className="shrink-0 text-xs tabular-nums text-slate-400 dark:text-slate-400">
                    {relativeTime(row.accessed_at)}
                  </time>
                </div>
                <p className="mt-1 truncate text-xs text-slate-400 dark:text-slate-400">
                  {row.user_id || "—"}
                  {row.ip_address ? ` · ${row.ip_address}` : ""}
                </p>
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-between gap-3 border-t border-white dark:border-slate-800/10 px-4 py-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Showing {filtered.length} of {rows.length} loaded
              {exhausted ? " · end of feed" : " · more available"}
            </p>
            {!exhausted && (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="rounded-md border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 px-3 py-1.5 text-xs font-medium text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-white dark:bg-slate-800/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-live motion-reduce:transition-none"
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** Ready-made fetcher for the platform audit endpoint. */
export async function fetchPlatformEvents(
  params: { limit: number; offset: number; signal: AbortSignal },
  api: Pick<AxiosInstance, "get">
): Promise<EventRow[]> {
  const res = await api.get<EventRow[]>(
    `/platform/audit?limit=${encodeURIComponent(params.limit)}&offset=${encodeURIComponent(params.offset)}`,
    { signal: params.signal },
  );
  return Array.isArray(res.data) ? res.data : [];
}

import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronsUpDown, ChevronUp, Download, FileText, Rows2, Rows3, Search } from "lucide-react";
import { InstitutionalEmptyState } from "../ui/InstitutionalEmptyState";
import { useUrlState, useUrlStateNumber } from "../../lib/useUrlState";
import { downloadCsv } from "../../lib/csv";

interface DataTableColumn<T> {
  key: string;
  header: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
  sortable?: boolean;
}

interface DataTableProps<T extends Record<string, any>> {
  data: T[];
  columns: DataTableColumn<T>[];
  emptyMessage?: string;
  emptyDescription?: string;
  showDensityToggle?: boolean;
  onRowClick?: (row: T) => void;
  keyField?: string;
  loading?: boolean;
  skeletonRows?: number;
  className?: string;
  /** Optional per-row expanded content (e.g. raw audit detail behind a narrative). */
  expandable?: (row: T) => React.ReactNode;
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Controlled search: when onSearchChange is set the caller owns filtering
   * (for example a server-side search on a paginated list). */
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  pageSize?: number;
  exportFilename?: string;
  /** Adds a checkbox column and a bulk bar. The caller owns the list. */
  selectable?: boolean;
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;
  /** Buttons for the selected rows, shown in the bulk bar (e.g. export). */
  bulkActions?: React.ReactNode;
  /** Why there is nothing to show. Each reason gets its own wording. */
  emptyKind?: "first-use" | "no-results" | "no-permission";
  /** A failed request keeps the rows it has and shows this above them. */
  errorMessage?: string;
  onRetry?: () => void;
  /** Keep search, sort and page in the query string so the view is shareable. */
  syncUrl?: boolean;
  /** Prefix for the URL keys when one page holds more than one table. */
  urlPrefix?: string;
  /** Flush mode when nested inside a Card so no double border appears. */
  embedded?: boolean;
}

const DENSITY_KEY = "table_density";
type Density = "comfortable" | "compact";

function readDensity(): Density {
  try {
    return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

function TableSkeleton({ columns, rows = 3 }: { columns: number; rows?: number }) {
  return (
    <tbody>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i} className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600">
          {Array.from({ length: columns }).map((_, j) => (
            <td key={j} className="px-5 py-3.5">
              <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded animate-pulse w-full max-w-[120px]" />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

export default function DataTable<T extends Record<string, any>>({
  data,
  columns,
  emptyMessage = "No records found",
  emptyDescription,
  showDensityToggle = true,
  onRowClick,
  keyField = "id" as string,
  loading = false,
  skeletonRows = 3,
  className = "",
  expandable,
  searchable = false,
  searchPlaceholder = "Filter rows…",
  searchValue,
  onSearchChange,
  pageSize = 0,
  exportFilename,
  selectable = false,
  selectedKeys = [],
  onSelectionChange,
  bulkActions,
  emptyKind,
  errorMessage,
  onRetry,
  syncUrl = false,
  urlPrefix = "",
  embedded = false,
}: DataTableProps<T>) {
  const { t } = useTranslation();
  const prefix = urlPrefix ? `${urlPrefix}_` : "";
  const [sortKeyRaw, setSortKeyRaw] = useUrlState(`${prefix}sort`, "", syncUrl);
  const sortKey = sortKeyRaw || null;
  const [sortDirRaw, setSortDir] = useUrlState(`${prefix}dir`, "asc", syncUrl);
  const sortDir: "asc" | "desc" = sortDirRaw === "desc" ? "desc" : "asc";
  const [query, setQuery] = useUrlState(`${prefix}q`, "", syncUrl);
  const [page, setPage] = useUrlStateNumber(`${prefix}page`, 1, syncUrl);
  const [density, setDensity] = useState<Density>(readDensity);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortKeyRaw(key);
      setSortDir("asc");
    }
    setPage(1);
  };

  const isColSortable = (col: DataTableColumn<T>) => {
    if (col.sortable === false) return false;
    const header = String(col.header ?? "").trim();
    const key = String(col.key ?? "").trim().toLowerCase();
    if (!header) return false;
    if (key === "action" || key === "actions") return false;
    return true;
  };
  const sortable = columns.some(isColSortable);

  const filtered = useMemo(() => {
    // A controlled search means the caller already filtered on the server.
    if (onSearchChange) return data;
    const q = query.trim().toLowerCase();
    if (!q) return data;
    return data.filter((row) =>
      Object.values(row).some((v) => String(v ?? "").toLowerCase().includes(q)),
    );
  }, [data, query, onSearchChange]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    return [...filtered].sort((a, b) => {
      const av = a[sortKey as keyof T];
      const bv = b[sortKey as keyof T];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "number" && typeof bv === "number") {
        return sortDir === "asc" ? av - bv : bv - av;
      }
      const cmp = String(av).localeCompare(String(bv), undefined, {
        numeric: true,
        sensitivity: "base",
      });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir]);

  const effectivePageSize = pageSize > 0 ? pageSize : 0;
  const totalPages = effectivePageSize ? Math.max(1, Math.ceil(sorted.length / effectivePageSize)) : 1;
  const currentPage = Math.min(page, totalPages);
  const visibleRows = effectivePageSize
    ? sorted.slice((currentPage - 1) * effectivePageSize, currentPage * effectivePageSize)
    : sorted;

  const keyOf = (row: T) => String((row as Record<string, unknown>)[keyField] ?? JSON.stringify(row));
  const selected = new Set(selectedKeys);
  const visibleKeys = visibleRows.map(keyOf);
  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selected.has(k));
  const cellPad = density === "compact" ? "px-5 py-1.5" : "px-5 py-3.5";

  const toggleRow = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectionChange?.([...next]);
  };

  const toggleAll = () => {
    const next = new Set(selected);
    if (allVisibleSelected) visibleKeys.forEach((k) => next.delete(k));
    else visibleKeys.forEach((k) => next.add(k));
    onSelectionChange?.([...next]);
  };

  const toggleDensity = () => {
    setDensity((d) => {
      const next: Density = d === "compact" ? "comfortable" : "compact";
      try {
        localStorage.setItem(DENSITY_KEY, next);
      } catch {
        /* private mode: the choice lasts for this page only */
      }
      return next;
    });
  };

  // Four reasons for an empty table, four different messages. "No data" tells a
  // new user nothing, and "adjust your filters" is wrong when none are set.
  const emptyCopy = (() => {
    if (errorMessage) {
      return {
        title: "Could not load this list",
        description: errorMessage,
        actionLabel: onRetry ? "Try again" : undefined,
        onAction: onRetry,
      };
    }
    if (emptyKind === "no-permission") {
      return {
        title: "You do not have access to this list",
        description: "Ask a school administrator for the role that includes it.",
      };
    }
    if (emptyKind === "no-results" || (data.length > 0 && visibleRows.length === 0)) {
      return {
        title: "No records match",
        description: emptyDescription ?? "Try adjusting your search or selected filter.",
        actionLabel: onSearchChange || query ? "Clear filters" : undefined,
        onAction:
          onSearchChange || query
            ? () => {
                if (onSearchChange) onSearchChange("");
                else setQuery("");
                setPage(1);
              }
            : undefined,
      };
    }
    return {
      title: emptyMessage,
      description: emptyDescription ?? "Nothing has been added yet. New records show up here.",
    };
  })();

  const exportCsv = () => {
    if (!exportFilename || sorted.length === 0) return;
    downloadCsv(
      exportFilename,
      columns.map((c) => c.header),
      sorted.map((row) => columns.map((c) => row[c.key])),
    );
  };

  return (
    <div className={`${embedded ? "" : "space-y-3"} ${className}`}>
      {(searchable || exportFilename || (showDensityToggle && data.length > 0)) && (
      <div className={`flex flex-wrap items-center justify-between gap-2 ${embedded ? "border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900/40 px-4 py-2.5" : ""}`}>
          {searchable ? (
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <input
                type="search"
                value={onSearchChange ? (searchValue ?? "") : query}
                onChange={(e) => {
                  if (onSearchChange) {
                    onSearchChange(e.target.value);
                  } else {
                    setQuery(e.target.value);
                  }
                  setPage(1);
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="input-field pl-9 py-2 text-sm"
              />
            </div>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {exportFilename && (
              <button
                type="button"
                onClick={exportCsv}
                disabled={sorted.length === 0}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export CSV
              </button>
            )}
            {showDensityToggle && data.length > 0 && (
            <button
              type="button"
              onClick={toggleDensity}
              className="btn-secondary px-3 py-1.5 text-xs"
              aria-pressed={density === "compact"}
              title={density === "compact" ? "Use comfortable rows" : "Use compact rows"}
            >
              {density === "compact" ? (
                <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Rows2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {density === "compact" ? "Comfortable" : "Compact"}
            </button>
            )}
          </div>
      </div>
      )}

      {selectable && selected.size > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-brand-100 bg-brand-50 px-3.5 py-2 text-sm text-brand-800"
        >
          <span className="font-medium tabular-nums">{selected.size} selected</span>
          {bulkActions && <div className="flex flex-wrap items-center gap-2">{bulkActions}</div>}
          <button
            type="button"
            onClick={() => onSelectionChange?.([])}
            className="ml-auto rounded px-2 py-1 text-xs font-medium underline hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
          >
            Clear selection
          </button>
        </div>
      )}

      {/* Phones get readable cards instead of a horizontally cramped table */}
      <div className={`${embedded ? "divide-y divide-slate-100 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600" : "space-y-3"} md:hidden`}>
        {loading ? (
          Array.from({ length: skeletonRows }).map((_, i) => (
            <div key={i} className={`${embedded ? "p-4 bg-white dark:bg-slate-800" : "rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4"}`}>
              <div className="h-4 w-1/3 rounded bg-slate-200 dark:bg-slate-700 animate-pulse mb-3" />
              <div className="h-4 w-2/3 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
          ))
        ) : visibleRows.length === 0 ? (
          <div className={`${embedded ? "bg-white dark:bg-slate-800 px-4 py-2" : "rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4"}`}>
            <InstitutionalEmptyState
              title={emptyCopy.title}
              description={emptyCopy.description}
              actionLabel={emptyCopy.actionLabel}
              onAction={emptyCopy.onAction}
              icon={FileText}
            />
          </div>
        ) : (
          visibleRows.map((row) => {
            const k = String((row as Record<string, unknown>)[keyField] ?? JSON.stringify(row));
            return (
              <div
                key={k}
                className={`${embedded ? "bg-white dark:bg-slate-800 p-4" : "rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4"} ${
                  onRowClick ? "cursor-pointer active:bg-slate-50 dark:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800" : ""
                }`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                role={onRowClick ? "button" : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={
                  onRowClick
                    ? (e: React.KeyboardEvent) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
              >
                <dl className="space-y-2">
                  {columns.map((col) => (
                    <div key={String(col.key)} className="flex items-start justify-between gap-4">
                      <dt className="shrink-0 text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                        {col.header}
                      </dt>
                      <dd className="min-w-0 break-words text-right text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">
                        {col.render ? col.render(row) : String((row as Record<string, unknown>)[col.key] ?? "—")}
                      </dd>
                    </div>
                  ))}
                </dl>
                {expandable && (
                  <details className="mt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-2">
                    <summary className="cursor-pointer list-none text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                      {t("common.audit_details")}
                    </summary>
                    <div className="mt-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{expandable(row)}</div>
                  </details>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Desktop tabular grid */}
      <div className={`hidden md:block overflow-x-auto bg-white dark:bg-slate-800 ${embedded ? "border-t border-slate-200 dark:border-slate-700 dark:border-slate-600" : "rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600"}`}>
        <table className="w-full text-left min-w-[600px]">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-900/75 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
              {selectable && (
                <th className="px-4 py-2.5 w-10">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    aria-label="Select every row on this page"
                    className="h-4 w-4 rounded border-slate-400 dark:border-slate-600 text-brand-800 focus-visible:ring-2 focus-visible:ring-brand-800"
                  />
                </th>
              )}
              {columns.map((col) => (
                <th
                  key={String(col.key)}
                  aria-sort={
                    sortable && isColSortable(col) && sortKey === String(col.key)
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                  className={`px-5 py-2.5 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap ${col.className ?? ""}`}
                >
                  {sortable && isColSortable(col) ? (
                    <button
                      type="button"
                      onClick={() => handleSort(String(col.key))}
                      className="inline-flex items-center gap-1 rounded hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
                      aria-label={`Sort by ${col.header}`}
                    >
                      {col.header}
                      {sortKey === String(col.key) ? (
                        sortDir === "asc" ? (
                          <ChevronUp className="h-3.5 w-3.5 text-brand-800" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-brand-800" aria-hidden="true" />
                        )
                      ) : (
                        <ChevronsUpDown className="h-3.5 w-3.5 text-slate-400 dark:text-slate-400" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
              {onRowClick && (
                <th className="px-5 py-2.5 text-right text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton columns={columns.length} rows={skeletonRows} />
          ) : visibleRows.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0) + (onRowClick ? 1 : 0)} className="p-4">
                  <InstitutionalEmptyState
                    title={emptyCopy.title}
                    description={emptyCopy.description}
                    actionLabel={emptyCopy.actionLabel}
                    onAction={emptyCopy.onAction}
                    icon={FileText}
                  />
                </td>
              </tr>
            </tbody>
          ) : (
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map((row) => {
                const k = String((row as Record<string, unknown>)[keyField] ?? JSON.stringify(row));
                return (
                  <React.Fragment key={k}>
                    <tr
                      className={`hover:bg-slate-50 dark:bg-slate-900/80 transition-colors ${
                        onRowClick ? "cursor-pointer" : ""
                      }`}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                    >
                      {selectable && (
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selected.has(keyOf(row))}
                            onChange={() => toggleRow(keyOf(row))}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Select row ${keyOf(row)}`}
                            className="h-4 w-4 rounded border-slate-400 dark:border-slate-600 text-brand-800 focus-visible:ring-2 focus-visible:ring-brand-800"
                          />
                        </td>
                      )}
                      {columns.map((col) => (
                        <td
                          key={String(col.key)}
                          className={`${cellPad} text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50 whitespace-nowrap tabular-nums ${col.className ?? ""}`}
                        >
                          {col.render ? col.render(row) : String((row as Record<string, unknown>)[col.key] ?? "—")}
                        </td>
                      ))}
                      {onRowClick && (
                        <td className={`${cellPad} text-right`}>
                          {/* A real button keeps the table's row semantics: a
                              <tr> must not take role="button". */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRowClick(row);
                            }}
                            className="rounded px-2 py-1 text-xs font-medium text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
                            aria-label={`Open ${keyOf(row)}`}
                          >
                            Open
                          </button>
                        </td>
                      )}
                    </tr>
                    {expandable && (
                      <tr key={k + "-expanded"} className="bg-slate-50 dark:bg-slate-900/60">
                        <td colSpan={columns.length + (selectable ? 1 : 0) + (onRowClick ? 1 : 0)} className="px-5 py-3 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
                          <details className="group">
                            <summary className="cursor-pointer list-none inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 group-open:text-slate-900 dark:text-slate-100 dark:text-slate-50">
                              <span className="inline-block transition-transform group-open:rotate-90">›</span>
                              {t("common.audit_details")}
                            </summary>
                            <div className="mt-2 ml-4">{expandable(row)}</div>
                          </details>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          )}
        </table>
      </div>

      {effectivePageSize > 0 && sorted.length > effectivePageSize && (
        <div className={`flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 ${embedded ? "border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 px-5 py-3" : "pt-1"}`}>
          <span className="tabular-nums">
            Showing {(currentPage - 1) * effectivePageSize + 1}–
            {Math.min(currentPage * effectivePageSize, sorted.length)} of {sorted.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              className="btn-secondary px-3 py-1 text-xs"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              className="btn-secondary px-3 py-1 text-xs"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

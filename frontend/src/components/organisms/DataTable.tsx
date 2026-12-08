import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronsUpDown, ChevronUp, Download, FileText, Search } from "lucide-react";
import { InstitutionalEmptyState } from "../ui/InstitutionalEmptyState";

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
  onRowClick?: (row: T) => void;
  keyField?: string;
  loading?: boolean;
  skeletonRows?: number;
  className?: string;
  /** Optional per-row expanded content (e.g. raw audit detail behind a narrative). */
  expandable?: (row: T) => React.ReactNode;
  searchable?: boolean;
  searchPlaceholder?: string;
  pageSize?: number;
  exportFilename?: string;
}

function TableSkeleton({ columns, rows = 3 }: { columns: number; rows?: number }) {
  return (
    <tbody>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i} className="border-b border-slate-100">
          {Array.from({ length: columns }).map((_, j) => (
            <td key={j} className="px-5 py-3.5">
              <div className="h-4 bg-slate-200 rounded animate-pulse w-full max-w-[120px]" />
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
  onRowClick,
  keyField = "id" as string,
  loading = false,
  skeletonRows = 3,
  className = "",
  expandable,
  searchable = false,
  searchPlaceholder = "Filter rows…",
  pageSize = 0,
  exportFilename,
}: DataTableProps<T>) {
  const { t } = useTranslation();
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
    setPage(1);
  };

  const sortable = columns.some((c) => c.sortable !== false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data;
    return data.filter((row) =>
      Object.values(row).some((v) => String(v ?? "").toLowerCase().includes(q)),
    );
  }, [data, query]);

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

  const exportCsv = () => {
    if (!exportFilename || sorted.length === 0) return;
    const escape = (val: unknown) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const header = columns.map((c) => escape(c.header)).join(",");
    const lines = sorted.map((row) =>
      columns.map((c) => escape(row[c.key])).join(","),
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={`space-y-3 ${className}`}>
      {(searchable || exportFilename) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {searchable ? (
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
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
        </div>
      )}

      {/* Phones get readable cards instead of a horizontally cramped table */}
      <div className="space-y-3 md:hidden">
        {loading ? (
          Array.from({ length: skeletonRows }).map((_, i) => (
            <div key={i} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="h-4 w-1/3 rounded bg-slate-200 animate-pulse mb-3" />
              <div className="h-4 w-2/3 rounded bg-slate-100 animate-pulse" />
            </div>
          ))
        ) : visibleRows.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <InstitutionalEmptyState
              title={emptyMessage}
              description="No records match the current view. Try adjusting your search or filters."
              icon={FileText}
            />
          </div>
        ) : (
          visibleRows.map((row) => {
            const k = String((row as Record<string, unknown>)[keyField] ?? JSON.stringify(row));
            return (
              <div
                key={k}
                className={`rounded-xl border border-slate-200 bg-white p-4 ${
                  onRowClick ? "cursor-pointer active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800" : ""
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
                      <dt className="shrink-0 text-xs font-medium text-slate-600">
                        {col.header}
                      </dt>
                      <dd className="min-w-0 break-words text-right text-sm text-slate-900 tabular-nums">
                        {col.render ? col.render(row) : String((row as Record<string, unknown>)[col.key] ?? "—")}
                      </dd>
                    </div>
                  ))}
                </dl>
                {expandable && (
                  <details className="mt-3 border-t border-slate-100 pt-2">
                    <summary className="cursor-pointer list-none text-xs font-medium text-slate-600">
                      {t("common.audit_details")}
                    </summary>
                    <div className="mt-2 text-sm text-slate-700">{expandable(row)}</div>
                  </details>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Desktop tabular grid */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left min-w-[600px]">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              {columns.map((col) => (
                <th
                  key={String(col.key)}
                  className={`px-5 py-3 text-xs font-semibold text-slate-600 whitespace-nowrap ${col.className ?? ""}`}
                >
                  {sortable && col.sortable !== false ? (
                    <button
                      type="button"
                      onClick={() => handleSort(String(col.key))}
                      className="inline-flex items-center gap-1 rounded hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 transition-colors"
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
                        <ChevronsUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton columns={columns.length} rows={skeletonRows} />
          ) : visibleRows.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={columns.length} className="p-4">
                  <InstitutionalEmptyState
                    title={emptyMessage}
                    description="No records match the current view. Try adjusting your search or filters."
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
                      className={`hover:bg-slate-50/80 transition-colors ${
                        onRowClick ? "cursor-pointer focus-visible:outline-none focus-visible:bg-slate-100" : ""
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
                      {columns.map((col) => (
                        <td
                          key={String(col.key)}
                          className={`px-5 py-3.5 text-sm text-slate-900 whitespace-nowrap tabular-nums ${col.className ?? ""}`}
                        >
                          {col.render ? col.render(row) : String((row as Record<string, unknown>)[col.key] ?? "—")}
                        </td>
                      ))}
                    </tr>
                    {expandable && (
                      <tr key={k + "-expanded"} className="bg-slate-50/60">
                        <td colSpan={columns.length} className="px-5 py-3 text-sm text-slate-700 border-t border-slate-100">
                          <details className="group">
                            <summary className="cursor-pointer list-none inline-flex items-center gap-2 text-xs font-medium text-slate-600 group-open:text-slate-900">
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
        <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
          <span className="tabular-nums">
            Showing {(currentPage - 1) * effectivePageSize + 1}–
            {Math.min(currentPage * effectivePageSize, sorted.length)} of {sorted.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn-secondary px-3 py-1 text-xs"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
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

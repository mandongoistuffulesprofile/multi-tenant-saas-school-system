import React from "react";
import { Receipt, FileSpreadsheet, UserMinus, X } from "lucide-react";

export interface FloatingBulkDockProps {
  selectedCount: number;
  onClear: () => void;
  onBatchInvoice?: () => void;
  onExportCsv?: () => void;
  onTerminate?: () => void;
}

export const FloatingBulkDock: React.FC<FloatingBulkDockProps> = ({
  selectedCount,
  onClear,
  onBatchInvoice,
  onExportCsv,
  onTerminate,
}) => {
  if (selectedCount === 0) return null;

  return (
    <div className="fixed bottom-6 inset-x-0 mx-auto max-w-xl z-50 px-4">
      <div className="bg-brand-900 text-white rounded-xl px-4 py-3 shadow-lg border border-brand-700/80 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs font-mono">
          <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-accent-500 px-1.5 text-white font-semibold text-[11px] tabular-nums">
            {selectedCount}
          </span>
          <span className="text-brand-100">selected</span>
        </div>
        <div className="h-4 w-px bg-white dark:bg-slate-800/15" aria-hidden="true" />
        <div className="flex items-center gap-2">
          {onBatchInvoice && (
            <button
              type="button"
              onClick={onBatchInvoice}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-800/10 hover:bg-white dark:bg-slate-800/15 border border-white dark:border-slate-800/15 transition-colors text-white"
            >
              <Receipt className="w-3.5 h-3.5 text-accent-400" aria-hidden="true" />
              Batch Invoice
            </button>
          )}
          {onTerminate && (
            <button
              type="button"
              onClick={onTerminate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-800/10 hover:bg-white dark:bg-slate-800/15 border border-white dark:border-slate-800/15 transition-colors text-white"
            >
              <UserMinus className="w-3.5 h-3.5 text-danger-50" aria-hidden="true" />
              Terminate
            </button>
          )}
          {onExportCsv && (
            <button
              type="button"
              onClick={onExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-800/10 hover:bg-white dark:bg-slate-800/15 border border-white dark:border-slate-800/15 transition-colors text-white"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-status-live" aria-hidden="true" />
              Export Selected
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear selection"
          className="text-brand-100 hover:text-white p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default FloatingBulkDock;

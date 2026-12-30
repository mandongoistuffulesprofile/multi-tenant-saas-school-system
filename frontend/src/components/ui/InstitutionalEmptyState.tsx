import React from "react";
import { FileSpreadsheet, Plus } from "lucide-react";

export interface InstitutionalEmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
}

export const InstitutionalEmptyState: React.FC<InstitutionalEmptyStateProps> = ({
  title,
  description,
  actionLabel,
  onAction,
  icon: Icon = FileSpreadsheet,
}) => {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 text-slate-400 dark:text-slate-400">
        <Icon className="h-7 w-7 stroke-[1.5]" aria-hidden="true" />
      </div>
      <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500 dark:text-slate-400">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="btn-primary mt-4 px-3.5 py-1.5 text-xs"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {actionLabel}
        </button>
      )}
    </div>
  );
};
export default InstitutionalEmptyState;

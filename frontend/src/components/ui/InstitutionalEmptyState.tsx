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
    <div className="flex flex-col items-center justify-center p-10 text-center border border-dashed border-slate-300 rounded-xl my-2 bg-slate-50/70">
      <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs mb-3 text-slate-600">
        <Icon className="w-6 h-6 stroke-[1.5]" aria-hidden="true" />
      </div>
      <h3 className="text-sm font-semibold text-slate-900 tracking-tight">{title}</h3>
      <p className="text-xs text-slate-600 max-w-sm mt-1.5 mb-5 leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="btn-primary px-3.5 py-2 text-xs"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {actionLabel}
        </button>
      )}
    </div>
  );
};
export default InstitutionalEmptyState;

import React from "react";
import { Landmark, User } from "lucide-react";

export interface SponsorshipBadgeProps {
  sponsorName?: string | null;
  grantCode?: string | null;
  splitRatio?: string;
}

export const SponsorshipBadge: React.FC<SponsorshipBadgeProps> = ({
  sponsorName,
  grantCode,
  splitRatio = "80/20",
}) => {
  if (!sponsorName) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border border-slate-200 dark:border-slate-700 dark:border-slate-600">
        <User className="w-3 h-3 text-slate-400 dark:text-slate-400" aria-hidden="true" />
        <span>Self / Guardian</span>
      </span>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-brand-50 text-brand-700 border border-brand-100">
      <Landmark className="w-3 h-3 text-brand-700 stroke-[1.75]" aria-hidden="true" />
      <span className="font-semibold">{sponsorName}</span>
      <span className="text-[11px] px-1 rounded bg-brand-100 font-mono text-brand-800">
        {splitRatio}
      </span>
      {grantCode && <span className="text-[11px] font-mono text-brand-600">#{grantCode}</span>}
    </div>
  );
};

export default SponsorshipBadge;

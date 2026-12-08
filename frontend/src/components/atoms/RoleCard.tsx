import React from "react";

interface RoleCardProps {
  schoolName: string;
  subdomain: string;
  role: string;
  status: string;
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export default function RoleCard({
  schoolName,
  subdomain,
  role,
  status,
  selected = false,
  disabled = false,
  onClick,
}: RoleCardProps) {
  const base =
    "w-full flex items-center justify-between gap-3 p-4 rounded-xl border transition-colors duration-150 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700";
  const border = selected
    ? "border-brand-800 bg-brand-50 ring-2 ring-brand-800"
    : "border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${base} ${border} disabled:opacity-50 disabled:pointer-events-none`}
    >
      <div className="min-w-0">
        <div className="font-semibold text-slate-900 truncate">{schoolName}</div>
        <div className="text-xs text-slate-600 mt-0.5">
          {subdomain} &middot; {role}
        </div>
      </div>
      <span
        className={`inline-flex shrink-0 items-center px-2.5 py-0.5 rounded-md text-xs font-medium border capitalize ${
          status.toLowerCase() === "active"
            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
            : "bg-slate-100 text-slate-700 border-slate-200"
        }`}
      >
        {status.toLowerCase()}
      </span>
    </button>
  );
}

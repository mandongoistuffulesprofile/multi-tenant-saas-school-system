import React, { ReactNode } from "react";

interface TopBarProps {
  /** Left cluster: brand + sidebar toggle. */
  left?: ReactNode;
  /** Center cluster: tenant context / search trigger. */
  center?: ReactNode;
  /** Right cluster: role, language toggle, sign-out. */
  right?: ReactNode;
  /** Optional impersonation banner rendered above the bar. */
  banner?: ReactNode;
  className?: string;
}

export default function TopBar({ left, center, right, banner, className = "" }: TopBarProps) {
  return (
    <header
      className={`sticky top-0 z-40 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600/80 bg-white dark:bg-slate-800/85 backdrop-blur-md supports-[backdrop-filter]:bg-white dark:bg-slate-800/75 print:hidden ${className}`}
    >
      {banner}
      <div className="flex h-14 items-center justify-between gap-4 px-4 md:px-6">
        <div className="flex items-center gap-3 min-w-0 shrink-0">{left}</div>
        <div className="hidden md:flex items-center gap-4 min-w-0">{center}</div>
        <div className="flex items-center gap-2.5 shrink-0">{right}</div>
      </div>
    </header>
  );
}
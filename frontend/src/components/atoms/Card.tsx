import React from "react";
import { Link } from "react-router-dom";
import HelpTip from "./HelpTip";

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  padded?: boolean;
  className?: string;
}

export default function Card({ children, padded = true, className = "", ...props }: CardProps) {
  return (
    <div className={`card ${padded ? "p-5" : ""} ${className}`} {...props}>
      {children}
    </div>
  );
}

export interface KPIStripProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  columns?: 2 | 3 | 4 | 5;
  className?: string;
}

const STRIP_COLS: Record<number, string> = {
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
  5: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5",
};

/**
 * Single hairline-divided executive metric strip (Stripe/Linear style).
 * Avoids floating card clutter while preserving strict tabular alignment.
 */
export function KPIStrip({ children, columns = 4, className = "", ...props }: KPIStripProps) {
  return (
    <div
      className={`card grid ${STRIP_COLS[columns]} divide-y sm:divide-y-0 sm:divide-x divide-slate-200 ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export type KPITone = "default" | "success" | "warning" | "danger";

export interface KPIStatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  footnote?: string;
  hint?: string;
  tone?: KPITone;
  trend?: { label: string; value: number; positive: boolean };
  icon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  /** When true, omits the outer card border/shadow (used inside KPIStrip). */
  bare?: boolean;
  /** Optional navigation target for interactive drill-down metrics. */
  to?: string;
  onClick?: () => void;
  className?: string;
}

const FOOTNOTE_TONES: Record<KPITone, string> = {
  default: "text-slate-500",
  success: "text-success",
  warning: "text-warning-700",
  danger: "text-danger",
};

export function KPIStatCard({
  title,
  value,
  subtitle,
  footnote,
  hint,
  tone = "default",
  trend,
  icon: Icon,
  bare = false,
  to,
  onClick,
  className = "",
}: KPIStatCardProps) {
  const trendText = trend
    ? `${trend.value} ${trend.label}`
    : undefined;

  const content = (
    <div className="flex h-full flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-slate-500">
          <span className="truncate">{title}</span>
          {hint && <HelpTip text={hint} />}
        </span>
        {Icon && (
          <Icon className="h-4 w-4 shrink-0 text-slate-400 stroke-[1.75]" aria-hidden="true" />
        )}
      </div>

      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums leading-none">
          {value}
        </span>
        {subtitle && (
          <span className="text-xs font-normal text-slate-500 whitespace-nowrap">{subtitle}</span>
        )}
      </div>

      {(footnote || trendText) && (
        <p
          className={`text-xs leading-snug tabular-nums ${
            trend
              ? trend.positive
                ? "text-success font-medium"
                : "text-warning-700 font-medium"
              : FOOTNOTE_TONES[tone]
          }`}
        >
          {footnote || trendText}
        </p>
      )}
    </div>
  );

  const shellClass = bare
    ? `p-5 ${to || onClick ? "transition-colors hover:bg-slate-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-800" : ""} ${className}`
    : `card p-5 h-full ${to || onClick ? "transition-colors hover:bg-slate-50/70 hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800" : ""} ${className}`;

  if (to) {
    return (
      <Link to={to} className={`block ${shellClass}`}>
        {content}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`block w-full text-left ${shellClass}`}>
        {content}
      </button>
    );
  }
  return <div className={shellClass}>{content}</div>;
}

import React from "react";
import { Link } from "react-router-dom";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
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
 * High-contrast hairline-divided executive metric strip (Stripe/Linear standard).
 * Preserves crisp borders and strict tabular alignment with zero card clutter.
 */
export function KPIStrip({ children, columns = 4, className = "", ...props }: KPIStripProps) {
  return (
    <div
      className={`grid ${STRIP_COLS[columns]} overflow-hidden rounded-xl border border-slate-300 dark:border-slate-700 dark:border-slate-600 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-xs divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-700 ${className}`}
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
  trend?: {
    label: string;
    value: number | string;
    positive: boolean;
    direction?: "up" | "down" | "flat";
  };
  /** Optional 0–100 ratio bar rendered smoothly along the bottom of the metric cell. */
  progress?: number | null;
  icon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  /** When true, omits the outer card border/shadow (used inside KPIStrip). */
  bare?: boolean;
  /** Optional navigation target for interactive drill-down metrics. */
  to?: string;
  onClick?: () => void;
  className?: string;
}

const FOOTNOTE_TONES: Record<KPITone, string> = {
  default: "text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50",
  success: "text-success",
  warning: "text-warning-700",
  danger: "text-danger",
};

const TOP_ACCENT_TONES: Record<KPITone, string> = {
  default: "border-t-transparent",
  success: "border-t-success",
  warning: "border-t-warning",
  danger: "border-t-danger",
};

const PROGRESS_TONES: Record<KPITone, string> = {
  default: "bg-brand-800",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

export function KPIStatCard({
  title,
  value,
  subtitle,
  footnote,
  hint,
  tone = "default",
  trend,
  progress,
  icon: Icon,
  bare = false,
  to,
  onClick,
  className = "",
}: KPIStatCardProps) {
  const interactive = Boolean(to || onClick);
  const clampedProgress =
    progress != null && Number.isFinite(progress)
      ? Math.max(0, Math.min(100, progress))
      : null;

  const TrendIcon =
    trend?.direction === "flat"
      ? Minus
      : trend?.positive
        ? TrendingUp
        : TrendingDown;

  const trendBadgeClass =
    trend?.direction === "flat"
      ?           "bg-slate-100 dark:bg-slate-800 dark:bg-slate-700 border-slate-200 dark:border-slate-700 dark:border-slate-600 text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50"
      : trend?.positive
        ? "bg-success-50 border-success/25 text-success"
        : "bg-warning-50 border-warning/30 text-warning-700";

  const content = (
    <div className="flex h-full flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          <span className="truncate">{title}</span>
          {hint && <HelpTip text={hint} />}
        </span>
        {Icon && (
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 dark:border-slate-600/80 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 dark:bg-slate-700 text-slate-500 dark:text-slate-400 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 transition-colors duration-150 group-hover:border-slate-300 dark:border-slate-700 dark:border-slate-600 dark:group-hover:border-slate-500 dark:border-slate-600 group-hover:text-brand-800">
            <Icon className="h-3.5 w-3.5 stroke-[1.75]" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className="kpi-value text-[1.625rem] font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50 dark:text-slate-100 dark:text-slate-50 leading-none">
          {value}
        </span>
        {subtitle && (
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
            {subtitle}
          </span>
        )}
      </div>

      {clampedProgress !== null && (
        <div
          className="h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 dark:bg-slate-700"
          role="progressbar"
          aria-valuenow={Math.round(clampedProgress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={title}
        >
          <div
            className={`h-full rounded-full ${PROGRESS_TONES[tone]} transition-[width] duration-300 ease-out`}
            style={{ width: `${clampedProgress}%` }}
          />
        </div>
      )}

      {(trend || footnote) && (
        <div className="flex flex-wrap items-center gap-2 min-h-[1.25rem]">
          {trend && (
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-tight tabular-nums lining-nums transition-colors duration-150 ${trendBadgeClass}`}
            >
              <TrendIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {trend.value} {trend.label}
              </span>
            </span>
          )}
          {footnote && (
            <span className={`text-xs leading-snug tabular-nums lining-nums ${FOOTNOTE_TONES[tone]}`}>
              {footnote}
            </span>
          )}
        </div>
      )}
    </div>
  );

  const shellClass = bare
    ? `group p-5 border-t-2 ${TOP_ACCENT_TONES[tone]} transition-[background-color,border-color] duration-150 ease-out ${
        interactive
          ? "hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-700/80 hover:border-t-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-800"
          : ""
      } ${className}`
    : `group rounded-xl border border-slate-300 dark:border-slate-700 dark:border-slate-600 dark:border-slate-700 dark:border-slate-600 border-t-2 ${TOP_ACCENT_TONES[tone]} bg-white dark:bg-slate-800 p-5 h-full shadow-xs transition-[background-color,border-color] duration-150 ease-out ${
        interactive
          ? "hover:bg-slate-50 dark:bg-slate-900/80 dark:hover:bg-slate-700/80 hover:border-slate-400 dark:border-slate-600 dark:hover:border-slate-500 dark:border-slate-600 hover:border-t-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
          : ""
      } ${className}`;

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

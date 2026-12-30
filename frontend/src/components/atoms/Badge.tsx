import React from "react";
import { useTranslation } from "react-i18next";

export type LevelCode = "EE" | "ME" | "AE" | "BE";

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  children: React.ReactNode;
  variant?: "default" | "success" | "info" | "warning" | "danger" | "level";
  level?: LevelCode;
  className?: string;
}

// Tints come from the design tokens, not raw Tailwind palettes. Text shades are
// the darkest one that passes 4.5:1 on its own tint.
const LEVEL_COLORS: Record<LevelCode, string> = {
  EE: "bg-success-50 dark:bg-success-50/20 text-success dark:text-emerald-300 border-success/20 dark:border-emerald-700",
  ME: "bg-brand-50 dark:bg-brand-50/20 text-brand-700 dark:text-blue-300 border-brand-100 dark:border-blue-800",
  AE: "bg-warning-50 dark:bg-warning-50/20 text-warning-700 dark:text-amber-300 border-warning/20 dark:border-amber-700",
  BE: "bg-danger-50 dark:bg-danger-50/20 text-danger dark:text-red-300 border-danger/20 dark:border-red-800",
};

const VARIANTS: Record<string, string> = {
  default: "bg-slate-100 dark:bg-slate-800/80 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border-slate-200 dark:border-slate-700 dark:border-slate-600/80 dark:border-slate-600",
  success: "bg-success-50 dark:bg-success-50/20 text-success dark:text-emerald-300 border-success/20 dark:border-emerald-700",
  info: "bg-brand-50 dark:bg-brand-50/20 text-brand-700 dark:text-blue-300 border-brand-100 dark:border-blue-800",
  warning: "bg-warning-50 dark:bg-warning-50/20 text-warning-700 dark:text-amber-300 border-warning/20 dark:border-amber-700",
  danger: "bg-danger-50 dark:bg-danger-50/20 text-danger dark:text-red-300 border-danger/20 dark:border-red-800",
  level: "",
};

export default function Badge({
  children,
  variant = "default",
  level,
  className = "",
  ...props
}: BadgeProps) {
  const color = level ? LEVEL_COLORS[level] : VARIANTS[variant];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium border whitespace-nowrap ${color} ${className}`}
      {...props}
    >
      {children}
    </span>
  );
}

export function LevelBadge({ level, className }: { level: LevelCode; className?: string }) {
  const { t } = useTranslation();
  const labels: Record<LevelCode, string> = {
    EE: t("level_exceeding"),
    ME: t("level_meeting"),
    AE: t("level_approaching"),
    BE: t("level_below"),
  };
  return (
    <Badge variant="level" level={level} className={className}>
      {level} {labels[level]}
    </Badge>
  );
}

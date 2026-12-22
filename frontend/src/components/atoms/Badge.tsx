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
  EE: "bg-success-50 text-success border-success/20",
  ME: "bg-brand-50 text-brand-700 border-brand-100",
  AE: "bg-warning-50 text-warning-700 border-warning/20",
  BE: "bg-danger-50 text-danger border-danger/20",
};

const VARIANTS: Record<string, string> = {
  default: "bg-slate-100/80 text-slate-700 border-slate-200/80",
  success: "bg-success-50 text-success border-success/20",
  info: "bg-brand-50 text-brand-700 border-brand-100",
  warning: "bg-warning-50 text-warning-700 border-warning/20",
  danger: "bg-danger-50 text-danger border-danger/20",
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

import React from "react";
import { useTranslation } from "react-i18next";

export type LevelCode = "EE" | "ME" | "AE" | "BE";

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  children: React.ReactNode;
  variant?: "default" | "success" | "info" | "warning" | "danger" | "level";
  level?: LevelCode;
  className?: string;
}

const LEVEL_COLORS: Record<LevelCode, string> = {
  EE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ME: "bg-blue-50 text-blue-800 border-blue-200",
  AE: "bg-amber-50 text-amber-900 border-amber-200",
  BE: "bg-red-50 text-red-800 border-red-200",
};

const VARIANTS: Record<string, string> = {
  default: "bg-slate-100 text-slate-700 border-slate-200",
  success: "bg-emerald-50 text-emerald-800 border-emerald-200",
  info: "bg-blue-50 text-blue-800 border-blue-200",
  warning: "bg-amber-50 text-amber-900 border-amber-200",
  danger: "bg-red-50 text-red-800 border-red-200",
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
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium border whitespace-nowrap ${color} ${className}`}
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

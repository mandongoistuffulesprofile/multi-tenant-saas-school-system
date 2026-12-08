import React from "react";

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

interface KPIStatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  trend?: { label: string; value: number; positive: boolean };
  icon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
}

export function KPIStatCard({
  title,
  value,
  subtitle,
  trend,
  icon: Icon,
}: KPIStatCardProps) {
  return (
    <Card padded>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-600">{title}</p>
          <div className="flex items-baseline gap-1.5 mt-1.5">
            <span className="text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
              {value}
            </span>
            {subtitle && <span className="text-xs text-slate-600">{subtitle}</span>}
          </div>
          {trend && (
            <p
              className={`text-xs font-medium mt-1.5 tabular-nums ${
                trend.positive ? "text-emerald-700" : "text-red-700"
              }`}
            >
              {trend.label} {trend.value > 0 ? "+" : ""}
              {trend.value}
            </p>
          )}
        </div>
        {Icon && (
          <div className="shrink-0 p-2 rounded-lg bg-slate-100 text-slate-600">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </div>
        )}
      </div>
    </Card>
  );
}

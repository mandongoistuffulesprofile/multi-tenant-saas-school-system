import React from "react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "danger-outline" | "ghost";
  size?: "sm" | "md" | "lg";
  fullWidth?: boolean;
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    fullWidth = false,
    loading = false,
    className = "",
    disabled,
    children,
    ...props
  },
  ref,
) {
  const base =
    "inline-flex items-center justify-center gap-1.5 font-medium rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap shrink-0";
  const variants: Record<string, string> = {
    primary:
      "bg-brand-800 text-white hover:bg-brand-900 focus-visible:ring-brand-700",
    secondary:
      "bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 dark:text-slate-50 dark:text-slate-100 dark:text-slate-50 border border-slate-300 dark:border-slate-700 dark:border-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-700 hover:border-slate-400 dark:border-slate-600 dark:hover:border-slate-500 dark:border-slate-600 focus-visible:ring-brand-700",
    danger:
      "bg-danger text-white hover:bg-red-800 focus-visible:ring-red-600",
    "danger-outline":
      "bg-white dark:bg-slate-800 text-danger border border-danger/30 hover:bg-danger-50 dark:hover:bg-red-950 hover:border-danger/50 focus-visible:ring-red-600",
    ghost:
      "text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-800 dark:bg-slate-800 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 dark:hover:text-slate-100 dark:text-slate-50 focus-visible:ring-brand-700",
  };
  const sizes: Record<string, string> = {
    sm: "px-3 py-1.5 text-xs h-8",
    md: "px-4 py-2 text-sm h-9",
    lg: "px-5 py-2.5 text-sm h-10",
  };

  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={`${base} ${variants[variant]} ${sizes[size]} ${
        fullWidth ? "w-full" : ""
      } ${className}`}
      {...props}
    >
      {loading && (
        <svg
          className="animate-spin -ml-0.5 h-3.5 w-3.5 text-current shrink-0"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          />
        </svg>
      )}
      {children}
    </button>
  );
});

export default Button;

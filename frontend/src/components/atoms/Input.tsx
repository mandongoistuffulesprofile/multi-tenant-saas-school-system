import React, { useId } from "react";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helper?: string;
  fullWidth?: boolean;
}

export default function Input({
  label,
  error,
  helper,
  fullWidth = false,
  className = "",
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = props.id || generatedId;
  const errorId = `${inputId}-error`;
  const helperId = `${inputId}-helper`;
  return (
    <div className={fullWidth ? "w-full" : undefined}>
      {label && <label className="label" htmlFor={inputId}>
        {label}
      </label>}
      <input
        id={inputId}
        {...props}
        // `className` belongs to the control only. Applying it to the wrapper
        // too (as this did) pushed padding utilities such as pl-10 onto the
        // div, which indented the label and the error text with it.
        className={`input-field ${error ? "border-red-500 focus:ring-red-500 focus:border-red-500" : ""} ${className}`}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={error ? errorId : helper ? helperId : undefined}
      />
      {error && (
        <p id={errorId} className="text-xs text-red-600 dark:text-red-300 dark:text-red-400 mt-1" role="alert">
          {error}
        </p>
      )}
      {helper && !error && (
        <p id={helperId} className="text-xs text-gray-500 dark:text-slate-400 mt-1">
          {helper}
        </p>
      )}
    </div>
  );
}

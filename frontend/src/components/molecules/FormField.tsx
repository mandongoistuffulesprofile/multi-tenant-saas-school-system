import React from "react";
import Input from "../atoms/Input";

interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}

export default function Label({ children, required = false, className = "", ...props }: LabelProps) {
  return (
    <label className={`label ${className}`} {...props}>
      {children}
      {required && (
        <span className="text-danger ml-1" aria-label="required">
          *
        </span>
      )}
    </label>
  );
}

interface FieldProps {
  label?: React.ReactNode;
  required?: boolean;
  error?: string;
  helper?: string;
  children: React.ReactNode;
  className?: string;
}

export function FormField({
  label,
  required,
  error,
  helper,
  children,
  className = "",
}: FieldProps) {
  return (
    <div className={`w-full space-y-1 ${className}`}>
      {label && <Label required={required}>{label}</Label>}
      {children}
      {error && (
        <p className="text-xs text-red-700 dark:text-red-300 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
      {helper && !error && <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{helper}</p>}
    </div>
  );
}

interface SearchInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  placeholder?: string;
  className?: string;
}

export function SearchInput({ placeholder, className = "", ...props }: SearchInputProps) {
  return (
    <Input
      placeholder={placeholder ?? "Search..."}
      className={`pl-10 pr-4 ${className}`}
      {...props}
    />
  );
}

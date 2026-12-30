import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Info, ShieldAlert } from "lucide-react";
import Dialog from "./Dialog";
import Button from "../atoms/Button";

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  /** Plain-English summary of the real-world consequence so teachers/admins never guess. */
  consequence?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "warning" | "primary";
  loading?: boolean;
  /** Optional safety word (e.g. school subdomain or "SUSPEND") the user must type for irreversible actions. */
  requireTypedMatch?: string;
  /**
   * 1: ordinary confirm, 2: consequence is important, 3: irreversible, show the
   * before/after values and make the user type a word. Derived from the variant
   * when omitted.
   */
  tier?: 1 | 2 | 3;
  /** Field-by-field change, shown for tier 3 money and tenant actions. */
  diff?: { label: string; before: string; after: string }[];
}

export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  consequence,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  loading = false,
  requireTypedMatch,
  tier,
  diff,
}: ConfirmDialogProps) {
  const effectiveTier: 1 | 2 | 3 = tier ?? (requireTypedMatch ? 3 : variant === "danger" ? 2 : 1);
  const [typed, setTyped] = useState("");
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);

  // Only a tier-3 action asks for a word: a routine confirm must stay quick.
  const matchRequired =
    effectiveTier === 3 && Boolean(requireTypedMatch && requireTypedMatch.trim().length > 0);
  const matchOk = !matchRequired || typed.trim() === requireTypedMatch?.trim();

  const iconCfg =
    variant === "danger"
      ? {
          wrap: "bg-danger-50 text-danger border-danger/30",
          Icon: ShieldAlert,
          consequenceWrap: "bg-danger-50/70 border-danger/25 text-danger",
        }
      : variant === "warning"
        ? {
            wrap: "bg-warning-50 text-warning-700 border-warning/30",
            Icon: AlertTriangle,
            consequenceWrap: "bg-warning-50 border-warning/25 text-warning-700",
          }
        : {
            wrap: "bg-brand-50 text-brand-800 border-brand-600/20",
            Icon: Info,
            consequenceWrap: "bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 dark:border-slate-600 text-slate-800 dark:text-slate-100 dark:text-slate-50",
          };

  const Icon = iconCfg.Icon;

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!loading) onClose();
      }}
      title={title}
      className="max-w-md"
      initialFocusRef={cancelBtnRef}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${iconCfg.wrap}`}
            aria-hidden="true"
          >
            <Icon className="h-4 w-4" />
          </span>
          <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{description}</p>
        </div>

        {consequence && (
          <div className={`rounded-lg border p-3 text-xs leading-relaxed ${iconCfg.consequenceWrap}`}>
            <p className="font-semibold mb-0.5">What happens next</p>
            <p>{consequence}</p>
          </div>
        )}

        {diff && diff.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <p className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Before and after
            </p>
            <dl className="divide-y divide-slate-100 text-xs">
              {diff.map((row) => (
                <div key={row.label} className="grid grid-cols-[1fr_auto] gap-2 px-3 py-2">
                  <dt className="font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{row.label}</dt>
                  <dd className="flex items-center gap-2 tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400 line-through">{row.before}</span>
                    <span aria-hidden="true">→</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{row.after}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {matchRequired && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Type <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">{requireTypedMatch}</span> to continue
            </label>
            <input
              type="text"
              className="input-field font-mono text-sm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireTypedMatch}
              disabled={loading}
            />
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
          <Button
            ref={cancelBtnRef}
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={variant === "danger" ? "danger" : "primary"}
            size="sm"
            loading={loading}
            disabled={!matchOk || loading}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

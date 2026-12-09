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
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState("");
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);

  const matchRequired = Boolean(requireTypedMatch && requireTypedMatch.trim().length > 0);
  const matchOk = !matchRequired || typed.trim() === requireTypedMatch?.trim();

  const iconCfg =
    variant === "danger"
      ? {
          wrap: "bg-red-50 text-red-700 border-red-200",
          Icon: ShieldAlert,
          consequenceWrap: "bg-red-50/70 border-red-200 text-red-900",
        }
      : variant === "warning"
        ? {
            wrap: "bg-amber-50 text-amber-700 border-amber-200",
            Icon: AlertTriangle,
            consequenceWrap: "bg-amber-50/80 border-amber-200 text-amber-950",
          }
        : {
            wrap: "bg-brand-50 text-brand-800 border-brand-200",
            Icon: Info,
            consequenceWrap: "bg-slate-50 border-slate-200 text-slate-800",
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
          <p className="text-sm leading-relaxed text-slate-700">{description}</p>
        </div>

        {consequence && (
          <div className={`rounded-lg border p-3 text-xs leading-relaxed ${iconCfg.consequenceWrap}`}>
            <p className="font-semibold mb-0.5">What happens next</p>
            <p>{consequence}</p>
          </div>
        )}

        {matchRequired && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Type <span className="font-mono font-semibold text-slate-900">{requireTypedMatch}</span> to continue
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

        <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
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

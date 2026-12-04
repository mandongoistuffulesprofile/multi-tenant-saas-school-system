import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Dialog from "../dialog/Dialog";

/**
 * In-page confirmation for destructive actions.
 *
 * `window.confirm` is styled by the browser, cannot name the object being
 * deleted, and on mobile shows a URL-ish origin line. Worse, it cannot say what
 * will be lost. This provider keeps the call-site simple:
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: "Delete this register?", body: "..." }))) return;
 *
 * The buttons are labelled with the action ("Delete register", "Keep register")
 * and focus starts on Cancel, so a stray Enter key cannot delete a register.
 */
export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Destructive actions get the danger button; the cancel button keeps focus. */
  destructive?: boolean;
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (confirmed: boolean) => void;
}

// Used only when a component renders outside the provider (unit tests, a
// story). Better than throwing: the action still asks before proceeding.
const browserConfirm: ConfirmFn = async (options) =>
  window.confirm([options.title, options.body].filter(Boolean).join("\n\n"));

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const pendingRef = useRef<PendingConfirm | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        const entry: PendingConfirm = { options, resolve };
        pendingRef.current = entry;
        setPending(entry);
      }),
    []
  );

  const settle = useCallback((confirmed: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(confirmed);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={pending !== null}
        onClose={() => settle(false)}
        title={pending?.options.title}
        initialFocusRef={cancelRef}
      >
        {pending?.options.body && (
          <p className="text-sm leading-relaxed text-slate-700">{pending.options.body}</p>
        )}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            ref={cancelRef}
            onClick={() => settle(false)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-800"
          >
            {pending?.options.cancelLabel ?? "Cancel"}
          </button>
          <button
            type="button"
            onClick={() => settle(true)}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 text-sm font-semibold text-white transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
              pending?.options.destructive
                ? "bg-danger hover:opacity-95 focus-visible:ring-danger"
                : "bg-brand-800 hover:bg-brand-700 focus-visible:ring-brand-800"
            }`}
          >
            {pending?.options.confirmLabel ?? "Confirm"}
          </button>
        </div>
      </Dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext) ?? browserConfirm;
}

export default ConfirmProvider;

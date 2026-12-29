import { create } from "zustand";

/**
 * A school can be stopped by the API for two reasons:
 *
 *   - 402 SUBSCRIPTION_EXPIRED: the subscription is not active, or it ended
 *     more than the grace period ago.
 *   - 403 TENANT_SUSPENDED: the school itself is suspended or archived.
 *
 * Both used to reach the pages as generic load errors, so staff saw "Unable to
 * load..." with no reason and no way forward. The API interceptor now records
 * the block here, and App renders one full-screen message for it, above every
 * route. The message stays until the page is reloaded, so a stale success
 * cannot hide an active block.
 */
export type AccountBlockCode = "SUBSCRIPTION_EXPIRED" | "TENANT_SUSPENDED";

export interface AccountBlock {
  code: AccountBlockCode;
  titleKey: string;
  messageKey: string;
  /** English default used when the active locale has no translation yet. */
  title: string;
  message: string;
}

const COPY: Record<
  AccountBlockCode,
  { titleKey: string; messageKey: string; title: string; message: string }
> = {
  SUBSCRIPTION_EXPIRED: {
    titleKey: "account_block.subscription_expired.title",
    messageKey: "account_block.subscription_expired.message",
    title: "This school's subscription has ended",
    message:
      "The school can read and change nothing until the subscription is renewed. Ask your school administrator to contact Skulapp support to renew it.",
  },
  TENANT_SUSPENDED: {
    titleKey: "account_block.tenant_suspended.title",
    messageKey: "account_block.tenant_suspended.message",
    title: "This school's account is suspended",
    message:
      "The school cannot use Skulapp while the account is suspended. Ask your school administrator to contact Skulapp support.",
  },
};

/** Maps an API failure to a block, or null when the failure is not a block. */
export function accountBlockFromError(error: unknown): AccountBlock | null {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  const status = response?.status;
  const code = String(response?.data?.code ?? "").toUpperCase();
  if (code !== "SUBSCRIPTION_EXPIRED" && code !== "TENANT_SUSPENDED") return null;
  // Trust the code, but require the status that goes with it.
  if (code === "SUBSCRIPTION_EXPIRED" && status !== 402) return null;
  if (code === "TENANT_SUSPENDED" && status !== 403) return null;
  return { code, ...COPY[code] };
}

interface AccountStatusState {
  block: AccountBlock | null;
  readOnly: boolean;
  setBlock: (block: AccountBlock) => void;
  clearBlock: () => void;
  setReadOnly: (readOnly: boolean) => void;
}

export const useAccountStatus = create<AccountStatusState>((set) => ({
  block: null,
  readOnly: false,
  setBlock: (block) => set({ block }),
  clearBlock: () => set({ block: null }),
  setReadOnly: (readOnly) => set({ readOnly }),
}));

/** Records a block or paused notice from an API error. Safe to call for every error. */
export function noteApiError(error: unknown): void {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  if (response?.status === 403 && String(response?.data?.code ?? "").toUpperCase() === "TENANT_PAUSED") {
    useAccountStatus.getState().setReadOnly(true);
    return;
  }
  const block = accountBlockFromError(error);
  if (block) useAccountStatus.getState().setBlock(block);
}

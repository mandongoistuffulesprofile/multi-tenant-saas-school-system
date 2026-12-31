import { beforeEach, describe, expect, it } from "vitest";
import { accountBlockFromError, noteApiError, useAccountStatus } from "./accountStatus";

function apiError(status: number, code: string) {
  return { response: { status, data: { code, message: "server message" } } };
}

describe("accountBlockFromError", () => {
  it("maps an expired subscription to a block", () => {
    const block = accountBlockFromError(apiError(402, "SUBSCRIPTION_EXPIRED"));
    expect(block?.code).toBe("SUBSCRIPTION_EXPIRED");
    expect(block?.title).toContain("subscription");
  });

  it("maps a suspended school to a block", () => {
    const block = accountBlockFromError(apiError(403, "TENANT_SUSPENDED"));
    expect(block?.code).toBe("TENANT_SUSPENDED");
    expect(block?.message).toContain("suspended");
  });

  it("ignores other 401/403/500 responses", () => {
    expect(accountBlockFromError(apiError(401, "INVALID_CREDENTIALS"))).toBeNull();
    expect(accountBlockFromError(apiError(403, "NO_ACTIVE_SCHOOL"))).toBeNull();
    expect(accountBlockFromError(apiError(500, "DB_ERROR"))).toBeNull();
  });

  it("requires the status that belongs to the code", () => {
    expect(accountBlockFromError(apiError(403, "SUBSCRIPTION_EXPIRED"))).toBeNull();
    expect(accountBlockFromError(apiError(402, "TENANT_SUSPENDED"))).toBeNull();
  });

  it("ignores a network error with no response", () => {
    expect(accountBlockFromError({ message: "Network Error" })).toBeNull();
    expect(accountBlockFromError(null)).toBeNull();
  });
});

describe("noteApiError", () => {
  beforeEach(() => {
    useAccountStatus.getState().clearBlock();
    useAccountStatus.getState().setReadOnly(false);
  });

  it("sets the block so the app can render it", () => {
    noteApiError(apiError(402, "SUBSCRIPTION_EXPIRED"));
    expect(useAccountStatus.getState().block?.code).toBe("SUBSCRIPTION_EXPIRED");
  });

  it("sets read-only notice instead of a block for a paused school", () => {
    useAccountStatus.getState().setReadOnly(false);
    noteApiError(apiError(403, "TENANT_PAUSED"));
    expect(useAccountStatus.getState().readOnly).toBe(true);
    expect(useAccountStatus.getState().block).toBeNull();
  });

  it("does not replace a block with an unrelated error", () => {
    noteApiError(apiError(403, "TENANT_SUSPENDED"));
    noteApiError(apiError(500, "DB_ERROR"));
    expect(useAccountStatus.getState().block?.code).toBe("TENANT_SUSPENDED");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { requestDurableStorage } from "./durableStorage";

/**
 * These cases pin what the app gets when the browser says no, because that
 * answer is silent by design: the app keeps working with ordinary
 * localStorage, and the OS may reclaim it under storage pressure.
 */

const originalStorage = Object.getOwnPropertyDescriptor(navigator, "storage");

function stubStorage(value: unknown) {
  Object.defineProperty(navigator, "storage", { value, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalStorage) {
    Object.defineProperty(navigator, "storage", originalStorage);
  } else {
    delete (navigator as { storage?: unknown }).storage;
  }
});

describe("requestDurableStorage", () => {
  it("returns false when the browser has no Storage API", async () => {
    stubStorage(undefined);
    await expect(requestDurableStorage()).resolves.toBe(false);
  });

  it("returns true without asking again when storage is already persistent", async () => {
    const persist = vi.fn(async () => true);
    stubStorage({ persisted: async () => true, persist });
    await expect(requestDurableStorage()).resolves.toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it("returns false when the browser refuses the request", async () => {
    stubStorage({ persisted: async () => false, persist: async () => false });
    await expect(requestDurableStorage()).resolves.toBe(false);
  });

  it("asks at most once per call", async () => {
    const persist = vi.fn(async () => true);
    stubStorage({ persisted: async () => false, persist });
    await requestDurableStorage();
    await requestDurableStorage();
    // Second call sees persisted() still false in this stub, so it asks again;
    // what matters is that one call never asks twice.
    expect(persist).toHaveBeenCalledTimes(2);
  });
});

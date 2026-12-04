import { describe, expect, it } from "vitest";
import { handleServiceWorkerMessage } from "./serviceWorkerRegistration";

describe("service worker precache reporting", () => {
  it("raises an event when the offline copy could not be completed", () => {
    const handled = handleServiceWorkerMessage({
      type: "PRECACHE_STATUS",
      complete: false,
      failed: ["/assets/index-abc123.js"],
      failedCount: 1,
      installError: null,
    });

    expect(handled).not.toBeNull();
    expect(handled!.event).toBe("shule:offline-incomplete");
    expect(handled!.detail.failedCount).toBe(1);
    expect(handled!.detail.failed).toEqual(["/assets/index-abc123.js"]);
  });

  it("reports a shell install failure too", () => {
    const handled = handleServiceWorkerMessage({
      type: "PRECACHE_STATUS",
      complete: false,
      failed: [],
      failedCount: 0,
      installError: "Failed to fetch",
    });

    expect(handled?.detail.installError).toBe("Failed to fetch");
  });

  it("stays quiet when the cache is whole", () => {
    expect(
      handleServiceWorkerMessage({ type: "PRECACHE_STATUS", complete: true, failed: [], failedCount: 0 }),
    ).toBeNull();
  });

  it("ignores messages that are not precache reports", () => {
    expect(handleServiceWorkerMessage({ type: "SKIP_WAITING" })).toBeNull();
    expect(handleServiceWorkerMessage(null)).toBeNull();
    expect(handleServiceWorkerMessage("PRECACHE_STATUS")).toBeNull();
  });
});

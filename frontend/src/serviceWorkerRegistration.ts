/**
 * Production-only service-worker lifecycle.
 *
 * - The SW installs into the waiting state; it never activates over a live tab.
 * - The UI listens for `shule:sw-update-available` and offers a controlled
 *   reload, which posts SKIP_WAITING.
 * - controllerchange reloads once, and only if the page was already controlled
 *   (the first install must not reload the page under the user).
 */

const UPDATE_EVENT = "shule:sw-update-available";
const INCOMPLETE_EVENT = "shule:offline-incomplete";

let hadController = false;
let refreshing = false;

export interface OfflineCacheStatus {
  failedCount: number;
  failed: string[];
  installError: string | null;
}

/**
 * Maps a service-worker message to the window event it should raise, or null
 * when the message is not one the page acts on. Kept pure so the mapping can be
 * tested without a real worker.
 *
 * The worker reports a complete cache too; that is not news the UI needs, so it
 * maps to nothing rather than clearing a banner that may already be gone.
 */
export function handleServiceWorkerMessage(
  data: unknown,
): { event: string; detail: OfflineCacheStatus } | null {
  if (!data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  if (message.type !== "PRECACHE_STATUS" || message.complete === true) return null;

  const failed = Array.isArray(message.failed) ? message.failed.map(String) : [];
  const failedCount =
    typeof message.failedCount === "number" ? message.failedCount : failed.length;

  return {
    event: INCOMPLETE_EVENT,
    detail: {
      failedCount,
      failed,
      installError: typeof message.installError === "string" ? message.installError : null,
    },
  };
}

export function onOfflineCacheIncomplete(
  listener: (status: OfflineCacheStatus) => void,
): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<OfflineCacheStatus>).detail);
  window.addEventListener(INCOMPLETE_EVENT, handler);
  return () => window.removeEventListener(INCOMPLETE_EVENT, handler);
}

function announceUpdate(reg: ServiceWorkerRegistration) {
  if (!reg.waiting) return;
  window.dispatchEvent(new CustomEvent(UPDATE_EVENT));
}

export function onServiceWorkerUpdate(listener: () => void): () => void {
  window.addEventListener(UPDATE_EVENT, listener);
  return () => window.removeEventListener(UPDATE_EVENT, listener);
}

export async function applyServiceWorkerUpdate(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg?.waiting) {
    reg.waiting.postMessage({ type: "SKIP_WAITING" });
  } else {
    // No waiting worker (e.g. an update already activated): reload cleanly.
    window.location.reload();
  }
}

export function registerServiceWorker() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }

  const isProd = import.meta.env.PROD;

  hadController = Boolean(navigator.serviceWorker.controller);

  // The worker reports an incomplete offline copy once, on activate. Pages that
  // load afterwards ask for the status instead of missing it for good.
  navigator.serviceWorker.addEventListener("message", (event) => {
    const handled = handleServiceWorkerMessage(event.data);
    if (!handled) return;
    console.error(
      "[PWA] offline copy is incomplete:",
      handled.detail.failedCount,
      "file(s) could not be precached",
      handled.detail.failed,
      handled.detail.installError,
    );
    window.dispatchEvent(new CustomEvent(handled.event, { detail: handled.detail }));
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        // A worker may already be waiting from a previous visit.
        announceUpdate(reg);

        navigator.serviceWorker.ready
          .then((ready) => ready.active?.postMessage({ type: "REQUEST_PRECACHE_STATUS" }))
          .catch(() => undefined);

        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              announceUpdate(reg);
            }
          });
        });

        // Check for a new deployment when the app returns to the foreground.
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden) reg.update().catch(() => undefined);
        });
      })
      .catch((err) => {
        if (isProd) {
          console.error("Service worker registration failed:", err);
        } else {
          console.warn("Service worker registration skipped in dev:", err);
        }
      });
  });
}

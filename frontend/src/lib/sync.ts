// Sync service: replays the IndexedDB write queue when connectivity returns.
// Optimistic writes go to IndexedDB immediately; the sync worker drains the
// queue in batches through the backend /sync/push endpoint, which applies
// items idempotently, detects conflicts, and never overwrites one side
// silently. It also pulls server changes into the local records.

import {
  getQueue,
  removeFromQueue,
  bumpRetry,
  markDeadLetter,
  resetOpRetry,
  isOnline,
  getDeviceId,
  QueuedOp,
  applyServerVersion,
  applyServerChanges,
  PullChange,
} from "./offline";
import { useAuthStore } from "./authStore";
import { toast } from "./toast";

const BACKOFF_BASE_MS = 2000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
const PUSH_BATCH_SIZE = 200;
const PERIODIC_DRAIN_MS = 60 * 1000;
const PULL_PAGE_LIMIT = 500;
const PULL_MAX_PAGES = 20;
const SYNC_DEVICE_ID_KEY = "skulapp_sync_device_id";
const SYNC_DEVICE_REVOKED_KEY = "skulapp_sync_device_revoked";
const PULL_ENTITIES = ["ASSESSMENT_RESULT", "ATTENDANCE_MARK"] as const;

const ENTITY_BY_ENDPOINT: Record<string, string> = {
  "/assessment/results": "ASSESSMENT_RESULT",
  "/attendance/marks": "ATTENDANCE_MARK",
};

let syncing = false;
let listeners: (() => void)[] = [];

export function onSyncChange(fn: () => void) {
  listeners.push(fn);
  return () => {
    listeners = listeners.filter((f) => f !== fn);
  };
}
function emit() {
  listeners.forEach((f) => f());
}

export function isSyncing() {
  return syncing;
}

export { getQueue };
export type { QueuedOp };

function getTenantId(): string | null {
  return useAuthStore.getState().tenantId;
}

function apiErrorMessage(err: unknown): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string } | null;
  return String(e?.response?.data?.message || e?.message || "Network error");
}

function isPermanentStatus(status: number | undefined): boolean {
  return typeof status === "number" && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

function backoffDelay(retries: number): number {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, retries), BACKOFF_MAX_MS);
  // Jitter avoids every device reconnecting at the same instant.
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

export function isDeviceRevoked(): boolean {
  try {
    return localStorage.getItem(SYNC_DEVICE_REVOKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearDeviceRevoked(): void {
  try {
    localStorage.removeItem(SYNC_DEVICE_REVOKED_KEY);
  } catch {
    /* ignore */
  }
}

function setDeviceRevoked(): void {
  try {
    localStorage.setItem(SYNC_DEVICE_REVOKED_KEY, "1");
  } catch {
    /* ignore */
  }
}

function syncItemFor(op: QueuedOp) {
  const entityType = ENTITY_BY_ENDPOINT[op.endpoint] || "ATTENDANCE_MARK";
  const p = (op.payload as Record<string, unknown> | undefined) ?? {};
  const clientUUID = p.id ?? op.id;
  const clientVersion =
    typeof p.version === "number"
      ? p.version
      : typeof p.client_version === "number"
        ? p.client_version
        : 0;
  return {
    entity_type: entityType,
    entity_id: String(p.entity_id ?? ""),
    client_uuid: String(clientUUID),
    client_version: clientVersion,
    idempotency_key: op.idempotency_key ?? String(clientUUID),
    payload: op.payload,
  };
}

async function ensureDeviceEnrolled(api: {
  post: (url: string, body?: unknown) => Promise<{ data?: { device_id?: string } }>;
}): Promise<string> {
  try {
    const existing = localStorage.getItem(SYNC_DEVICE_ID_KEY);
    if (existing) return existing;
  } catch {
    /* storage unavailable */
  }
  const fingerprint = getDeviceId();
  const label =
    typeof navigator !== "undefined" && navigator.userAgent
      ? navigator.userAgent.slice(0, 80)
      : "Termly device";
  const res = await api.post("/sync/devices/enroll", { fingerprint, label });
  const deviceId = String(res?.data?.device_id || fingerprint);
  try {
    localStorage.setItem(SYNC_DEVICE_ID_KEY, deviceId);
  } catch {
    /* storage unavailable */
  }
  return deviceId;
}

/** Pull server changes for all syncable entities into the local records. */
export async function pullChanges(tenantIdArg?: string): Promise<number> {
  const tenantId = tenantIdArg || getTenantId();
  if (!tenantId || !isOnline()) return 0;
  let total = 0;
  try {
    const { api } = await import("./api");
    for (const entity of PULL_ENTITIES) {
      const cursorKey = `skulapp_sync_cursor_${tenantId}_${entity}`;
      let cursor = "";
      try {
        cursor = localStorage.getItem(cursorKey) || "";
      } catch {
        /* ignore */
      }
      for (let page = 0; page < PULL_MAX_PAGES; page += 1) {
        const params = new URLSearchParams({
          entity_type: entity,
          limit: String(PULL_PAGE_LIMIT),
        });
        if (cursor) params.set("cursor", cursor);
        const res = await api.get(`/sync/pull?${params.toString()}`);
        const changes: PullChange[] = Array.isArray(res.data?.changes) ? res.data.changes : [];
        await applyServerChanges(tenantId, changes);
        total += changes.length;
        let next = typeof res.data?.next_cursor === "string" ? res.data.next_cursor : "";
        if (!next && changes.length > 0) {
          const last = changes[changes.length - 1];
          if (last.changed_at && last.entity_id) next = `${last.changed_at}|${last.entity_id}`;
        }
        if (next) {
          try {
            localStorage.setItem(cursorKey, next);
          } catch {
            /* ignore */
          }
        }
        if (!res.data?.has_more || !next || next === cursor) break;
        cursor = next;
      }
    }
  } catch {
    // Offline or server unavailable: keep local data, retry on the next drain.
  }
  return total;
}

export async function syncNow(): Promise<{ synced: number; failed: number; conflicts: number }> {
  const tenantId = getTenantId();
  if (!tenantId) return { synced: 0, failed: 0, conflicts: 0 };
  if (syncing || !isOnline()) return { synced: 0, failed: 0, conflicts: 0 };
  syncing = true;
  emit();
  let synced = 0;
  let failed = 0;
  let conflicts = 0;

  try {
    const queue = await getQueue(tenantId);
    const dead = queue.filter((op) => op.dead_letter);
    const pending = queue.filter((op) => !op.dead_letter);
    const now = Date.now();
    const due = pending.filter((op) => !op.next_attempt_at || Date.parse(op.next_attempt_at) <= now);
    failed += dead.length + (pending.length - due.length);

    if (due.length > 0 && !isDeviceRevoked()) {
      try {
        const { api } = await import("./api");
        const deviceId = await ensureDeviceEnrolled(api);

        // Push in bounded batches so one large queue cannot exhaust the server.
        for (let i = 0; i < due.length; i += PUSH_BATCH_SIZE) {
          const chunk = due.slice(i, i + PUSH_BATCH_SIZE);
          const items = chunk.map(syncItemFor);
          const opByClientUUID = new Map<string, QueuedOp>();
          chunk.forEach((op) => {
            opByClientUUID.set(String((op.payload as Record<string, unknown> | undefined)?.id ?? op.id), op);
          });

          try {
            const res = await api.post("/sync/push", {
              device_id: deviceId,
              sync_type: "PUSH",
              items,
            });
            const results = res.data?.results ?? [];
            const seen = new Set<string>();
            for (const r of results) {
              const uuid = String(r?.client_uuid ?? "");
              const status = String(r?.status || "").toUpperCase();
              const op = opByClientUUID.get(uuid);
              if (!op) continue;
              seen.add(uuid);
              if (status === "APPLIED") {
                await removeFromQueue(tenantId, op.id);
                synced += 1;
                if (typeof r?.version === "number") {
                  await applyServerVersion(tenantId, op.endpoint, uuid, r.version);
                }
              } else if (status === "CONFLICT") {
                // The server keeps both sides; the op is no longer replayed.
                await removeFromQueue(tenantId, op.id);
                conflicts += 1;
              } else {
                const msg = String(r?.error || "Sync rejected this item");
                if (r?.retryable === false) {
                  await markDeadLetter(tenantId, op.id, msg);
                } else {
                  await bumpRetry(tenantId, op.id, {
                    error: msg,
                    nextAttemptAt: new Date(Date.now() + backoffDelay(op.retries)).toISOString(),
                  });
                }
                failed += 1;
              }
            }
            for (const op of chunk) {
              const uuid = String((op.payload as Record<string, unknown> | undefined)?.id ?? op.id);
              if (!seen.has(uuid)) {
                await bumpRetry(tenantId, op.id, {
                  error: "Sync response did not include this item",
                  nextAttemptAt: new Date(Date.now() + backoffDelay(op.retries)).toISOString(),
                });
                failed += 1;
              }
            }
          } catch (err: unknown) {
            const e = err as { response?: { status?: number; data?: { code?: string } } } | null;
            const status = e?.response?.status;
            const code = e?.response?.data?.code;
            if (code === "DEVICE_REVOKED" || code === "DEVICE_TENANT_MISMATCH") {
              setDeviceRevoked();
              toast(
                "This device was revoked by your school. Ask an administrator to enroll it again.",
                { type: "warning", duration: 6000 },
              );
              failed += chunk.length;
            } else if (isPermanentStatus(status)) {
              // 4xx validation error: dead-letter with the server message and
              // let the user retry or discard it in Sync Centre.
              const msg = apiErrorMessage(err);
              for (const op of chunk) {
                await markDeadLetter(tenantId, op.id, msg);
                failed += 1;
              }
            } else {
              // Network, timeout, 5xx, auth or rate limit: keep the work and
              // retry with capped exponential backoff. Never strand it.
              const msg = apiErrorMessage(err);
              for (const op of chunk) {
                await bumpRetry(tenantId, op.id, {
                  error: msg,
                  nextAttemptAt: new Date(Date.now() + backoffDelay(op.retries)).toISOString(),
                });
                failed += 1;
              }
            }
            // Stop this drain; the periodic timer or connection event retries.
            break;
          }
        }
      } catch (err: unknown) {
        // Device enrollment or API import failed before any batch ran.
        const msg = apiErrorMessage(err);
        for (const op of due) {
          await bumpRetry(tenantId, op.id, {
            error: msg,
            nextAttemptAt: new Date(Date.now() + backoffDelay(op.retries)).toISOString(),
          });
          failed += 1;
        }
      }
    }

    // Pull server changes even when the outbox is empty, so a device that was
    // offline catches up and learns the authoritative versions.
    await pullChanges(tenantId);
  } finally {
    syncing = false;
    emit();
  }
  if (synced > 0) toast(`Synced ${synced} change(s)`, { type: "success", duration: 3000 });
  if (conflicts > 0) toast(`${conflicts} change(s) need your resolution`, { type: "warning", duration: 4000 });
  if (failed > 0) toast(`${failed} change(s) pending retry`, { type: "warning", duration: 4000 });
  return { synced, failed, conflicts };
}

/** Retry a dead-letter or backed-off operation. */
export async function retryQueuedOp(tenantId: string, id: string): Promise<void> {
  await resetOpRetry(tenantId, id);
  emit();
  if (isOnline()) await syncNow();
}

/** Discard one queued operation after the user confirms. */
export async function discardQueuedOp(tenantId: string, id: string): Promise<void> {
  await removeFromQueue(tenantId, id);
  emit();
}

/**
 * Warn before logout when unsynced work is still on the device. The queue is
 * kept (not deleted) and drains after the next sign-in on the same tenant.
 */
export async function warnIfPendingOnLogout(): Promise<boolean> {
  try {
    const count = await pendingQueueCount();
    if (count <= 0) return true;
    if (typeof window === "undefined" || typeof window.confirm !== "function") return true;
    return window.confirm(
      `${count} change(s) haven't synced yet. They stay on this device and will sync after the next sign-in. Sign out now?`,
    );
  } catch {
    return true;
  }
}

/**
 * Register a Background Sync tag so the browser fires our outbox drain when
 * connectivity returns — even if the user killed the tab. Best-effort: the
 * call is a no-op when the browser doesn't support it (Safari).
 */
export function registerBackgroundSync(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((reg) => {
      // @ts-expect-error — sync is Chrome/Android-first; feature-detect.
      if (typeof reg.sync !== "undefined" && typeof reg.sync.register === "function") {
        // @ts-expect-error
        reg.sync.register("sync-outbox").catch(() => {
          /* unsupported */
        });
      }
    })
    .catch(() => {
      /* SW not ready */
    });
}

/**
 * Install the in-page hooks: online/visibility flush, periodic retry while
 * online, and SW message relay. Returns a disposer that removes every listener.
 */
export function installSyncHooks(): () => void {
  const handleOnline = () => {
    void syncNow();
  };
  const handleOffline = () => emit();
  const handleVisibility = () => {
    if (!document.hidden && isOnline()) void syncNow();
  };
  const handleMessage = (event: MessageEvent) => {
    if (event.data?.type === "TRIGGER_OUTBOX_DRAIN" && isOnline()) {
      void syncNow();
    }
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);
    navigator.serviceWorker?.addEventListener?.("message", handleMessage);
    timer = setInterval(() => {
      if (!isOnline() || document.hidden) return;
      pendingQueueCount()
        .then((n) => {
          if (n > 0) void syncNow();
        })
        .catch(() => undefined);
    }, PERIODIC_DRAIN_MS);
  }
  return () => {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      navigator.serviceWorker?.removeEventListener?.("message", handleMessage);
    }
    if (timer) clearInterval(timer);
  };
}

export async function queueCount(): Promise<number> {
  const tenantId = getTenantId();
  if (!tenantId) return 0;
  return (await getQueue(tenantId)).length;
}

export async function pendingQueueCount(): Promise<number> {
  const tenantId = getTenantId();
  if (!tenantId) return 0;
  const queue = await getQueue(tenantId);
  return queue.filter((op) => !op.dead_letter).length;
}

export { getDeviceId };

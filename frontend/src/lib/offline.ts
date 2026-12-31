// IndexedDB offline-first storage + sync queue for S2 Teacher PWA.
// Database is namespaced per tenant: skulapp_offline_<tenant_id>, version 2.

const DB_VERSION = 2;

type ID = string;

interface StoredRecord<T> {
  id: ID;
  payload: T;
  state: "pending" | "synced" | "conflict";
  updated_at: string;
  device_id?: string | null;
}

export interface QueuedOp {
  id: ID;
  type: "create" | "update" | "delete";
  endpoint: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  payload: unknown;
  idempotency_key?: string | null;
  created_at: string;
  retries: number;
  last_attempt?: string | null;
  next_attempt_at?: string | null;
  dead_letter?: boolean;
  last_error?: string | null;
}

type StoreName = "assessment_results" | "attendance_marks" | "sync_queue" | "reference_cache";

const STORE_SCHEMAS: Record<StoreName, { keyPath: string; autoIncrement: boolean }> = {
  assessment_results: { keyPath: "id", autoIncrement: false },
  attendance_marks: { keyPath: "id", autoIncrement: false },
  sync_queue: { keyPath: "id", autoIncrement: true },
  // Last successful copy of read-only reference data (registers, rosters,
  // assessment events) so a teacher can open a marking screen with no network.
  reference_cache: { keyPath: "key", autoIncrement: false },
};

const TENANT_KEY = "skulapp_offline_current_tenant";

let dbPromiseByTenant: Map<string, Promise<IDBDatabase>> = new Map();
let attachedTenantId: string | null = null;

function getDBName(tenantId: string): string {
  return `skulapp_offline_${tenantId}`;
}

function ensureTenantDB(tenantId: string): Promise<IDBDatabase> {
  let p = dbPromiseByTenant.get(tenantId);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const dbName = getDBName(tenantId);
      const req = indexedDB.open(dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const [name, schema] of Object.entries(STORE_SCHEMAS)) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: schema.keyPath, autoIncrement: schema.autoIncrement });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    });
    dbPromiseByTenant.set(tenantId, p);
  }
  return p;
}

async function tx<T>(tenantId: string, store: StoreName, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => void): Promise<T | undefined> {
  const database = await ensureTenantDB(tenantId);
  return new Promise((resolve, reject) => {
    const t = database.transaction([store], mode);
    const os = t.objectStore(store);
    try {
      fn(os);
    } catch (e) {
      t.abort();
      reject(e);
      return;
    }
    t.oncomplete = () => resolve(undefined);
    t.onerror = () => reject(t.error);
  });
}

async function getAll<T>(tenantId: string, store: StoreName): Promise<T[]> {
  const database = await ensureTenantDB(tenantId);
  return new Promise((resolve, reject) => {
    const t = database.transaction([store], "readonly");
    const os = t.objectStore(store);
    const req = os.getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function putRecord<T>(tenantId: string, store: StoreName, record: StoredRecord<T>): Promise<void> {
  await tx(tenantId, store, "readwrite", (os) => os.put(record));
}

async function deleteRecord(tenantId: string, store: StoreName, id: ID): Promise<void> {
  await tx(tenantId, store, "readwrite", (os) => os.delete(id));
}

async function clearStore(tenantId: string, store: StoreName): Promise<void> {
  await tx(tenantId, store, "readwrite", (os) => os.clear());
}

/* ============ Tenant-scoped offline service ============ */

/**
 * The offline layer is already namespaced by tenant at the IndexedDB level,
 * but shared staffroom PCs still leak data when the UI caches a tenant id once
 * and never re-derives it on auth/visibility change. This small service makes
 * the tenant boundary explicit: modules attach to a tenant, and the app detaches
 * on logout so no queued ops from the previous session can be replayed under the
 * next login.
 */
export async function attachOfflineTenant(tenantId: string): Promise<void> {
  if (!tenantId) throw new Error("offline: tenantId required");
  await ensureTenantDB(tenantId);
  attachedTenantId = tenantId;
}

export async function detachOfflineTenant(): Promise<void> {
  if (!attachedTenantId) return;
  // Never delete unsynced work on logout or session expiry. Keep the outbox
  // and pending records under the tenant database; only clear readable PII
  // caches so the next person on a shared staffroom PC cannot read them.
  try {
    await clearReadableOfflineCaches(attachedTenantId);
  } catch {
    /* best-effort: a shared PC still needs readable caches gone */
  }
  attachedTenantId = null;
}

/** Clear readable caches (reference data + localStorage collection copies) while
 * keeping the outbox and pending records intact. */
export async function clearReadableOfflineCaches(tenantId: string): Promise<void> {
  if (!tenantId) return;
  try {
    await clearStore(tenantId, "reference_cache");
  } catch {
    /* IndexedDB unavailable */
  }
  try {
    if (typeof localStorage === "undefined") return;
    const prefix = `skulapp_cache_${tenantId}_`;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* storage unavailable */
  }
}

/** Explicit "Remove offline data from this device" action (shared-PC option).
 * Purges queued work and cached records for the tenant. */
export async function purgeOfflineTenantData(tenantId?: string | null): Promise<void> {
  const target = tenantId || attachedTenantId || (await getOfflineTenantIdFromStorage());
  if (!target) return;
  try {
    await clearOfflineData(target);
  } catch {
    /* ignore */
  }
  await clearReadableOfflineCaches(target);
  await forgetOfflineTenantStorage();
  if (attachedTenantId === target) attachedTenantId = null;
}

export function currentOfflineTenantId(): string | null {
  return attachedTenantId;
}

export async function getOfflineTenantIdFromStorage(): Promise<string | null> {
  try {
    if (typeof localStorage === "undefined") return null;
    const tenant = localStorage.getItem(TENANT_KEY);
    if (!tenant) return null;
    const parsed = JSON.parse(tenant);
    return typeof parsed === "string" && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function rememberOfflineTenant(tenantId: string): Promise<void> {
  if (!tenantId) return;
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(TENANT_KEY, JSON.stringify(tenantId));
  } catch {
    /* ignore */
  }
}

export async function forgetOfflineTenantStorage(): Promise<void> {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(TENANT_KEY);
  } catch {
    /* ignore */
  }
}

export async function recordOfflineAssessment(tenantId: string, result: any, opts?: { enqueue?: boolean }): Promise<void> {
  const id = String(result.id ?? crypto.randomUUID());
  const payload = { ...result, id, client_uuid: result.client_uuid ?? id };
  const shouldEnqueue = opts?.enqueue !== false;
  await putRecord(tenantId, "assessment_results", {
    id,
    payload,
    state: shouldEnqueue ? "pending" : "synced",
    updated_at: new Date().toISOString(),
    device_id: payload.device_id ?? null,
  });
  if (shouldEnqueue) {
    await enqueueOp(tenantId, { type: "create", endpoint: "/assessment/results", method: "POST", payload });
  }
}

export async function recordOfflineAttendance(tenantId: string, mark: any, opts?: { enqueue?: boolean }): Promise<void> {
  const id = String(mark.id ?? crypto.randomUUID());
  const payload = { ...mark, id, client_uuid: mark.client_uuid ?? id, client_ts: mark.client_ts ?? new Date().toISOString() };
  const shouldEnqueue = opts?.enqueue !== false;
  await putRecord(tenantId, "attendance_marks", {
    id,
    payload,
    state: shouldEnqueue ? "pending" : "synced",
    updated_at: new Date().toISOString(),
    device_id: payload.device_id ?? null,
  });
  if (shouldEnqueue) {
    await enqueueOp(tenantId, { type: "create", endpoint: "/attendance/marks", method: "POST", payload });
  }
}

/* ============ Legacy record access (tenant-aware) ============ */

export async function getAssessmentResults(tenantId: string): Promise<StoredRecord<any>[]> {
  return getAll(tenantId, "assessment_results");
}
export async function getAttendanceMarks(tenantId: string): Promise<StoredRecord<any>[]> {
  return getAll(tenantId, "attendance_marks");
}

export async function deleteAssessmentResult(tenantId: string, id: ID): Promise<void> {
  await deleteRecord(tenantId, "assessment_results", id);
}

export async function deleteAttendanceMark(tenantId: string, id: ID): Promise<void> {
  await deleteRecord(tenantId, "attendance_marks", id);
}

/**
 * Reference data a teacher needs before they can mark anything: the register
 * list, the roster, the assessment events. It is cached on every successful
 * read so a later cold start with no network can still open the screen, and it
 * is labelled with when it was saved so the UI can say how old it is instead of
 * pretending it is live.
 */
export async function cacheReference<T>(tenantId: string, key: string, payload: T): Promise<void> {
  if (!tenantId) return;
  await tx(tenantId, "reference_cache", "readwrite", (store) =>
    store.put({ key, payload, cached_at: new Date().toISOString() })
  );
}

export async function readReference<T>(
  tenantId: string,
  key: string,
): Promise<{ data: T; cachedAt: string } | null> {
  if (!tenantId) return null;
  const database = await ensureTenantDB(tenantId);
  return new Promise((resolve, reject) => {
    const t = database.transaction(["reference_cache"], "readonly");
    const req = t.objectStore("reference_cache").get(key);
    req.onsuccess = () => {
      const row = req.result as { key: string; payload: T; cached_at: string } | undefined;
      resolve(row ? { data: row.payload, cachedAt: row.cached_at } : null);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearOfflineData(tenantId: string): Promise<void> {
  if (!tenantId) return;
  for (const store of ["assessment_results", "attendance_marks", "sync_queue", "reference_cache"] as StoreName[]) {
    await clearStore(tenantId, store);
  }
}

/* ============ Sync queue ============ */

const QUEUE_STORE = "sync_queue";

async function enqueueOp(tenantId: string, op: Omit<QueuedOp, "id" | "created_at" | "retries">): Promise<void> {
  // One random key per user intent. Content-derived keys swallowed legitimate
  // identical operations (for example two equal cash payments) for 24 hours.
  const intentKey = (op as any)?.idempotency_key || crypto.randomUUID();

  await tx(tenantId, QUEUE_STORE, "readwrite", (os) =>
    os.add({ ...op, id: crypto.randomUUID(), idempotency_key: intentKey, created_at: new Date().toISOString(), retries: 0 })
  );
}

export async function getQueue(tenantId: string): Promise<QueuedOp[]> {
  if (!tenantId) return [];
  return (await getAll(tenantId, QUEUE_STORE)) as QueuedOp[];
}

export async function removeFromQueue(tenantId: string, id: ID): Promise<void> {
  await deleteRecord(tenantId, QUEUE_STORE, id);
}

export async function bumpRetry(
  tenantId: string,
  id: ID,
  opts?: { error?: string; nextAttemptAt?: string | null },
): Promise<void> {
  const database = await ensureTenantDB(tenantId);
  await new Promise((resolve, reject) => {
    const t = database.transaction([QUEUE_STORE], "readwrite");
    const os = t.objectStore(QUEUE_STORE);
    const req = os.get(id);
    req.onsuccess = () => {
      const op = req.result as QueuedOp | undefined;
      if (!op) { resolve(undefined); return; }
      op.retries += 1;
      op.last_attempt = new Date().toISOString();
      if (opts?.nextAttemptAt !== undefined) op.next_attempt_at = opts.nextAttemptAt;
      if (opts?.error !== undefined) op.last_error = opts.error;
      os.put(op);
      t.oncomplete = () => resolve(undefined);
      t.onerror = () => reject(t.error);
    };
    req.onerror = () => reject(req.error);
  });
}

/** Move an operation to the dead-letter state (non-retryable server error). */
export async function markDeadLetter(tenantId: string, id: ID, error: string): Promise<void> {
  const database = await ensureTenantDB(tenantId);
  await new Promise((resolve, reject) => {
    const t = database.transaction([QUEUE_STORE], "readwrite");
    const os = t.objectStore(QUEUE_STORE);
    const req = os.get(id);
    req.onsuccess = () => {
      const op = req.result as QueuedOp | undefined;
      if (!op) { resolve(undefined); return; }
      op.dead_letter = true;
      op.last_error = error.slice(0, 500);
      op.last_attempt = new Date().toISOString();
      op.next_attempt_at = null;
      os.put(op);
      t.oncomplete = () => resolve(undefined);
      t.onerror = () => reject(t.error);
    };
    req.onerror = () => reject(req.error);
  });
}

/** Reset retry/backoff state so the user can retry a dead-letter or backed-off op. */
export async function resetOpRetry(tenantId: string, id: ID): Promise<void> {
  const database = await ensureTenantDB(tenantId);
  await new Promise((resolve, reject) => {
    const t = database.transaction([QUEUE_STORE], "readwrite");
    const os = t.objectStore(QUEUE_STORE);
    const req = os.get(id);
    req.onsuccess = () => {
      const op = req.result as QueuedOp | undefined;
      if (!op) { resolve(undefined); return; }
      op.retries = 0;
      op.dead_letter = false;
      op.last_error = null;
      op.next_attempt_at = null;
      os.put(op);
      t.oncomplete = () => resolve(undefined);
      t.onerror = () => reject(t.error);
    };
    req.onerror = () => reject(req.error);
  });
}

/** Store the authoritative version returned by a push so the next edit sends
 * the right base version. */
export async function applyServerVersion(
  tenantId: string,
  endpoint: string,
  clientUUID: string,
  version: number,
): Promise<void> {
  if (!version || !clientUUID) return;
  const store: StoreName | null =
    endpoint === "/assessment/results" ? "assessment_results" : endpoint === "/attendance/marks" ? "attendance_marks" : null;
  if (!store) return;
  const rows = await getAll<StoredRecord<any>>(tenantId, store);
  const match = rows.find((r) => String(r.payload?.client_uuid ?? r.id) === clientUUID || r.id === clientUUID);
  if (!match) return;
  await putRecord(tenantId, store, {
    ...match,
    state: "synced",
    updated_at: new Date().toISOString(),
    payload: { ...match.payload, version },
  });
}

export interface PullChange {
  entity_type: string;
  entity_id: string;
  client_uuid?: string;
  version?: number;
  deleted?: boolean;
  values?: Record<string, unknown>;
  changed_at?: string;
}

/** Apply changes from GET /sync/pull to the local record stores. Pending
 * outbox operations are not touched; the next push resolves them. */
export async function applyServerChanges(tenantId: string, changes: PullChange[]): Promise<void> {
  if (!tenantId || !Array.isArray(changes) || changes.length === 0) return;
  for (const ch of changes) {
    const type = String(ch.entity_type || "").toUpperCase();
    const store: StoreName | null =
      type === "ASSESSMENT_RESULT" ? "assessment_results" : type === "ATTENDANCE_MARK" ? "attendance_marks" : null;
    if (!store) continue;
    const localId = String(ch.client_uuid || ch.entity_id);
    const values = ch.values || {};
    const payload = {
      ...values,
      id: localId,
      client_uuid: localId,
      entity_id: ch.entity_id,
      version: ch.version ?? Number(values.version ?? 1),
    };
    if (ch.deleted) {
      await deleteRecord(tenantId, store, localId).catch(() => undefined);
      if (localId !== ch.entity_id) await deleteRecord(tenantId, store, ch.entity_id).catch(() => undefined);
      continue;
    }
    await putRecord(tenantId, store, {
      id: localId,
      payload,
      state: "synced",
      updated_at: ch.changed_at || new Date().toISOString(),
      device_id: (values.device_id as string | undefined) ?? null,
    });
  }
}

/* ============ Read-only collection cache ============ */

// API reads fail closed offline (the service worker answers /api with 503),
// so the marking screen needs the last successful register/learner list to
// render after a cold offline reload.
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function cacheCollection<T>(tenantId: string, name: string, rows: T[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      `skulapp_cache_${tenantId}_${name}`,
      JSON.stringify({ saved_at: Date.now(), rows }),
    );
  } catch {
    /* quota/private mode: cache is best-effort */
  }
}

export function readCachedCollection<T>(tenantId: string, name: string): T[] | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(`skulapp_cache_${tenantId}_${name}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { saved_at?: number; rows?: T[] };
    if (!Array.isArray(parsed?.rows)) return null;
    if (Date.now() - Number(parsed.saved_at ?? 0) > CACHE_TTL_MS) {
      localStorage.removeItem(`skulapp_cache_${tenantId}_${name}`);
      return null;
    }
    return parsed.rows;
  } catch {
    return null;
  }
}

export function isOnline(): boolean {
  return typeof navigator !== "undefined" ? navigator.onLine : true;
}

const DEVICE_ID_KEY = "edu_device_id";

export function getDeviceId(): string {
  if (typeof localStorage === "undefined") return "unknown";
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    try {
      localStorage.setItem(DEVICE_ID_KEY, id);
    } catch {
      /* storage unavailable — fall back to in-memory id */
    }
  }
  return id;
}

import axios from "axios";
import { useAuthStore } from "./authStore";
import { getClientSource } from "./clientSource";
import { noteApiError } from "./accountStatus";

const API_BASE = import.meta.env.VITE_API_BASE || "/api/v1";

export const api = axios.create({
  baseURL: API_BASE,
  headers: {
    "Content-Type": "application/json",
  },
  // Credentials (cookies) are sent cross-origin so HttpOnly session cookies
  // are attached to every request.
  withCredentials: true,
});

// A cookie-only request. Impersonation replaces the in-memory bearer token with
// the school-scoped read-only token while the browser still holds the platform
// admin's HttpOnly cookies. Ending the support session must use those cookies,
// not the impersonation bearer token, which is not allowed on platform routes.
function readCookie(name: string): string | undefined {
  const prefix = `${name}=`;
  const row = document.cookie.split("; ").find((item) => item.startsWith(prefix));
  return row ? decodeURIComponent(row.slice(prefix.length)) : undefined;
}

function readCsrfToken(): string | undefined {
  return readCookie("csrf_token") || readCookie("__Host-csrf_token");
}

export async function postWithSessionCookie(url: string) {
  const csrf = readCsrfToken();
  return axios.post(`${API_BASE}${url}`, {}, {
    withCredentials: true,
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
  });
}

const PUBLIC_API_BASE = import.meta.env.VITE_PUBLIC_API_BASE || "";

export const publicApi = PUBLIC_API_BASE
  ? axios.create({ baseURL: PUBLIC_API_BASE, headers: { "Content-Type": "application/json" } })
  : api;

export async function fetchPublicSealedDocument(token: string) {
  if (!token) return null;
  try {
    const { data } = await publicApi.get("/v/" + encodeURIComponent(token));
    return { kind: "verified", data: data as PublicSealedDocumentPayload } as const;
  } catch (error: unknown) {
    if (!axios.isAxiosError(error) || !error.response) return null;
    if (error.response.status === 404) return { kind: "not_found" } as const;
    if (error.response.status === 410)
      return { kind: "revoked", data: error.response.data as PublicSealedDocumentPayload } as const;
    return null;
  }
}

/** Discriminated result of a public verification attempt. `verified` wraps the
 * payload so the three outcomes cannot be confused with a document that merely
 * happens to have a `kind` field. */
export type PublicSealedDocumentResult =
  | { kind: "not_found" }
  | { kind: "revoked"; data: PublicSealedDocumentPayload }
  | { kind: "verified"; data: PublicSealedDocumentPayload };

export type PublicSealedDocumentPayload = {
  doc_id: string;
  tenant_id: string;
  doc_type: string;
  human_ref_code: string;
  status: string;
  sealed_at?: string;
  revoked_at?: string;
  revocation_reason?: string;
};

// Endpoints that must never require authentication. These stay public so a
// login/refresh flow can bootstrap a session without a cookie yet.
const PUBLIC_PATHS = [
  "/auth/login",
  "/auth/refresh",
  "/auth/otp/request",
  "/auth/otp/verify",
  "/auth/password/reset/request",
  "/auth/password/reset/confirm",
  "/auth/password/reset/questions",
  "/auth/password/reset/answers",
  "/auth/password/reset/assistance",
  "/auth/password/reset/code",
  "/auth/recovery/questions",
  "/auth/parent/activate",
  "/auth/invite/accept",
  "/auth/school-host",
];

function isPublicPath(url?: string) {
  if (!url) return false;
  return PUBLIC_PATHS.some((p) => url.includes(p));
}

// Idempotency key for mutating requests. One random UUID is generated per user
// intent (each new request), then reused by transport retries of that same
// request. A content-derived key swallowed legitimate identical operations
// (for example two equal cash payments) for 24 hours.
function newIntentKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `intent-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// On mutating requests (POST/PUT/PATCH/DELETE) that are not public, echo the
// CSRF cookie back in the X-CSRF-Token header (double-submit pattern). The
// backend enforces this for cookie-authenticated unsafe methods.
api.interceptors.request.use((config) => {
  // Administrative telemetry only: installed PWA vs browser, no user data.
  config.headers["X-Client-Source"] = getClientSource();
  if (isPublicPath(config.url)) {
    return config;
  }
  const bearer = useAuthStore.getState().token;
  if (bearer && !config.headers["Authorization"]) {
    config.headers["Authorization"] = `Bearer ${bearer}`;
  }
  if (
    config.method &&
    !["get", "head", "options"].includes(config.method.toLowerCase())
  ) {
    const token = readCsrfToken();
    if (token) {
      config.headers["X-CSRF-Token"] = token;
    }
    // Attach one idempotency key per intent. Retries reuse the config headers,
    // so the key stays stable for the same request.
    if (!config.headers["X-Idempotency-Key"]) {
      config.headers["X-Idempotency-Key"] = newIntentKey();
    }
  }
  return config;
});

// Single-flight guard: while a refresh is in progress, other 401s wait on the
// same promise instead of each firing their own refresh request.
let refreshPromise: Promise<string> | null = null;

function clearSession() {
  useAuthStore.getState().clearAuth();
}

async function runWithCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as unknown as { locks?: { request?: (name: string, cb: () => Promise<T>) => Promise<T> } })?.locks;
  if (locks?.request) {
    try {
      return await locks.request("termly-auth-refresh", fn);
    } catch {
      // Fall through to the local call if the lock API rejects.
    }
  }
  return fn();
}

async function performRefresh(): Promise<string> {
  // Use a bare axios call so the refresh request itself never re-enters
  // this interceptor (which would recurse forever on a 401). withCredentials
  // must be explicit: without it a cross-origin API never receives the
  // HttpOnly refresh cookie.
  const { data } = await runWithCrossTabLock(() =>
    axios.post(
      `${API_BASE}/auth/refresh`,
      {},
      { withCredentials: true, headers: { "Content-Type": "application/json" } }
    )
  );

  // The refresh endpoint returns the token pair flat, while login nests it
  // under `token_pair`. Accept either shape.
  const pair = data?.token_pair ?? data;
  const accessToken = pair?.access_token;
  if (!accessToken) {
    throw new Error("Invalid refresh response");
  }

  return accessToken;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // A suspended school or an ended subscription stops every school route.
    // Record it once so the app can show one clear blocking message.
    noteApiError(error);

    // Retry transient network failures a couple of times before surfacing.
    // The counter is the only guard: a boolean latch would stop after the
    // first retry and leave the second attempt unused.
    if (!error.response && originalRequest) {
      const attempts = (originalRequest._retryCount || 0) + 1;
      originalRequest._retryCount = attempts;
      if (attempts <= 2) {
        await new Promise((r) => setTimeout(r, 500 * attempts));
        return api(originalRequest);
      }
    }

    if (error.response?.status !== 401 || !originalRequest) {
      return Promise.reject(error);
    }

    // Never try to refresh the refresh endpoint, and never retry twice.
    const isAuthEndpoint =
      originalRequest.url?.includes("/auth/refresh") ||
      originalRequest.url?.includes("/auth/login");
    if (isAuthEndpoint || originalRequest._retry) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      if (!refreshPromise) {
        refreshPromise = performRefresh().finally(() => {
          refreshPromise = null;
        });
      }
      const accessToken = await refreshPromise;
      // Retry the original request; the cookie is re-attached automatically.
      return api(originalRequest);
    } catch (refreshError: unknown) {
      // Network error while refreshing: keep the session alive for read-only
      // offline use. Only log out when the server explicitly rejects the
      // refresh token (401/403).
      if (!axios.isAxiosError(refreshError) || !refreshError.response) {
        return Promise.reject(error);
      }
      clearSession();
      if (!window.location.pathname.startsWith("/login")) {
        window.location.href = "/login";
      }
      return Promise.reject(error);
    }
  }
);

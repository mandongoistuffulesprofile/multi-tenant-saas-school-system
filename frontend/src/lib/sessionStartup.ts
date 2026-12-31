import { useAuthStore } from "./authStore";

/**
 * Paths that do not need a signed-in session before they render. The landing
 * page, login and public legal pages must work without calling /me or
 * /auth/refresh, so an anonymous visitor never sees two 401 errors or a blank
 * page while auth boots.
 */
const PUBLIC_PATHS = new Set([
  "/",
  "/login",
  "/forgot-password",
  "/auth/otp",
  "/auth/reset",
  "/parent/activate",
  "/invite/accept",
  "/parent/forgot",
  "/privacy",
  "/terms",
  "/data-protection",
  "/dpa",
]);

export function isPublicPath(pathname: string): boolean {
  const path = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  return PUBLIC_PATHS.has(path) || path.startsWith("/v/");
}

/**
 * A signed-in browser has at least one of these: the readable CSRF cookie
 * (set with the HttpOnly session cookies) or the non-sensitive cached identity
 * used for offline rendering. If neither exists, public pages skip the auth
 * probe entirely.
 */
export function hasSessionHint(): boolean {
  try {
    if (localStorage.getItem("skulapp_session_v1")) return true;
    return document.cookie
      .split("; ")
      .some(
        (row) =>
          row.startsWith("csrf_token=") ||
          row.startsWith("__Host-csrf_token=") ||
          row.startsWith("access_token=") ||
          row.startsWith("__Host-access_token="),
      );
  } catch {
    return false;
  }
}

let started: Promise<void> | null = null;

/** Start the cookie-backed session bootstrap at most once. */
export function startSessionBootstrap(): Promise<void> {
  if (!started) {
    started = import("./bootstrapSession")
      .then(({ bootstrapSession }) => bootstrapSession())
      .catch(() => {
        useAuthStore.getState().setHydrated(true);
      });
  }
  return started;
}

/**
 * Run the session probe only when the current route needs a session, or when
 * there is a sign-in hint in this browser. The import is dynamic so the
 * landing page's first paint does not wait for auth code or network calls.
 */
export function maybeStartSessionBootstrap(pathname: string = window.location.pathname): void {
  if (useAuthStore.getState().hydrated) return;
  if (!isPublicPath(pathname) || hasSessionHint()) {
    void startSessionBootstrap();
  }
}

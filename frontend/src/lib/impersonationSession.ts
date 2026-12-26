import { api, postWithSessionCookie } from "./api";
import { useAuthStore } from "./authStore";

export const IMPERSONATION_KEYS = ["imp_school", "imp_session_id", "imp_expires_at"] as const;
const RETURN_KEY = "imp_return_identity";

type ReturnIdentity = {
  userId: string | null;
  tenantId: string | null;
  roles: string[];
};

export interface StartedImpersonation {
  sessionId: string;
  schoolName: string;
  expiresAt: string;
}

/**
 * Start an audited support session and switch the SPA to the read-only token
 * issued for the target school. Without the token swap the operator stays on
 * the platform identity and every school API answers 403.
 */
export async function beginImpersonation(input: {
  tenantId: string;
  reason: string;
  durationMinutes?: number;
}): Promise<StartedImpersonation> {
  const body: Record<string, unknown> = {
    tenant_id: input.tenantId,
    reason: input.reason,
  };
  if (input.durationMinutes != null) body.duration_minutes = input.durationMinutes;

  const res = await api.post("/platform/impersonations", body);
  const created = res.data || {};
  const sessionId = created.session_id || created.sessionId;
  if (!sessionId) throw new Error("Missing impersonation session id");

  const tokenRes = await api.get(`/platform/impersonations/${encodeURIComponent(sessionId)}/token`);
  const token = tokenRes.data || {};
  if (!token.access_token) throw new Error("Missing impersonation token");

  const auth = useAuthStore.getState();
  try {
    const returnIdentity: ReturnIdentity = {
      userId: auth.userId,
      tenantId: auth.tenantId,
      roles: auth.roles,
    };
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(returnIdentity));
    sessionStorage.setItem("imp_school", created.school_name || input.tenantId);
    sessionStorage.setItem("imp_session_id", sessionId);
    sessionStorage.setItem("imp_expires_at", created.expires_at || token.expires_at || "");
  } catch {
    // Storage can be unavailable; the server session still ends on logout.
  }

  auth.setAuth(
    token.access_token,
    "",
    token.user_id || created.target_user_id || "",
    token.tenant_id || created.target_tenant_id || input.tenantId,
    Array.isArray(token.roles) ? token.roles : [],
  );

  return {
    sessionId,
    schoolName: created.school_name || input.tenantId,
    expiresAt: created.expires_at || token.expires_at || "",
  };
}

/** End the support session through the platform admin's cookies and restore identity. */
export async function finishImpersonation(sessionId: string): Promise<void> {
  await postWithSessionCookie(`/platform/impersonations/${encodeURIComponent(sessionId)}/end`);

  let saved: ReturnIdentity | null = null;
  try {
    const raw = sessionStorage.getItem(RETURN_KEY);
    if (raw) saved = JSON.parse(raw) as ReturnIdentity;
  } catch {
    saved = null;
  }

  try {
    for (const key of IMPERSONATION_KEYS) sessionStorage.removeItem(key);
    sessionStorage.removeItem(RETURN_KEY);
    sessionStorage.removeItem("imp_restore");
    localStorage.removeItem("imp_school");
  } catch {
    // Nothing else to do.
  }

  const auth = useAuthStore.getState();
  if (saved?.userId && auth.setAuth) {
    auth.setAuth("", "", saved.userId, saved.tenantId || "", Array.isArray(saved.roles) ? saved.roles : []);
  } else {
    auth.clearAuth();
  }
}

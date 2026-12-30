import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import Card from "../components/atoms/Card";
import Button from "../components/atoms/Button";

interface InviteAccepted {
  user_id: string;
  tenant_id: string;
  email?: string;
  school_name?: string;
  roles?: string[];
  access_token: string;
  refresh_token: string;
}

/**
 * Public last mile of the staff invite: /staff sends an SMS with
 * /invite/accept?token=…, the invitee chooses a password here, and the server
 * answers with a session so there is no second login with a password just typed.
 *
 * The page never trusts the token: it only forwards it. Invalid, used and
 * expired invites all come back from POST /auth/invite/accept as 401 with a
 * code, and each gets the same recoverable dead end — ask the school admin.
 */
export default function InviteAcceptPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const setAuth = useAuthStore((state) => state.setAuth);

  const token = (params.get("token") || "").trim();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [saving, setSaving] = useState(false);

  const mismatch = confirm.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && password.length < 12;

  const canSubmit = useMemo(
    () => token !== "" && password.length >= 12 && password === confirm && !saving,
    [token, password, confirm, saving],
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.post<InviteAccepted>("/auth/invite/accept", {
        invite_token: token,
        new_password: password,
      });
      const data = res.data;
      setAuth(
        data.access_token,
        data.refresh_token,
        data.user_id,
        data.tenant_id,
        data.roles || [],
      );
      navigate("/dashboard", { replace: true });
    } catch (err: any) {
      const code = err?.response?.data?.code;
      if (code === "USE_SCHOOL_ADDRESS" && err?.response?.data?.redirect_url) {
        window.location.assign(err.response.data.redirect_url);
        return;
      }
      if (code === "INVALID_INVITE" || code === "INVITE_EXPIRED") {
        setExpired(true);
      } else if (code === "NO_ACTIVE_MEMBERSHIP") {
        setExpired(true);
        setError(err.response?.data?.message || "This invitation is no longer usable.");
      } else if (err?.response?.data?.message) {
        setError(err.response.data.message);
      } else if (!err?.response) {
        setError("Could not reach the server. Check your connection and try again.");
      } else {
        setError("The invitation could not be accepted. Ask your school administrator for a new one.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-display mb-1">Set your password</h1>
        <p className="text-body mb-6">
          You were invited to join a school on Termly. Choose a password to activate your account.
        </p>

        {!token && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-300">
            <p className="font-medium">This invite link is incomplete.</p>
            <p className="mt-1">
              Open the link from your SMS again, or ask your school administrator to send a new invitation.
            </p>
          </div>
        )}

        {expired && (
          <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-900 dark:text-red-300">
            <p className="font-medium">This invitation is invalid, expired or already used.</p>
            <p className="mt-1">Ask your school administrator for a new invitation, then open the new link.</p>
          </div>
        )}

        {token && !expired && (
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="label" htmlFor="password">
                New password
              </label>
              <input
                id="password"
                type="password"
                className="input-field"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={12}
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">At least 12 characters.</p>
              {tooShort && <p className="mt-1 text-xs text-red-600 dark:text-red-300">Password must be at least 12 characters.</p>}
            </div>

            <div>
              <label className="label" htmlFor="confirm">
                Confirm password
              </label>
              <input
                id="confirm"
                type="password"
                className="input-field"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
              {mismatch && <p className="mt-1 text-xs text-red-600 dark:text-red-300">The two passwords do not match.</p>}
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-900 dark:text-red-300">
                {error}
              </p>
            )}

            <Button variant="primary" type="submit" loading={saving} className="w-full">
              Activate account
            </Button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          Already activated? <Link className="text-brand-800 hover:underline" to="/login">Sign in</Link>
        </p>
      </Card>
    </div>
  );
}

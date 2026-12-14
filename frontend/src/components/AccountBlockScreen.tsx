import React from "react";
import { useAccountStatus } from "../lib/accountStatus";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import Button from "./atoms/Button";

/**
 * Full-screen stop for a suspended school or an ended subscription. It sits
 * above the router, so it also covers the login page: a suspended user who
 * signs in sees the reason, not a dashboard of failed loads.
 */
export default function AccountBlockScreen() {
  const block = useAccountStatus((state) => state.block);
  const clearBlock = useAccountStatus((state) => state.clearBlock);
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const [leaving, setLeaving] = React.useState(false);

  if (!block) return null;

  const signOut = async () => {
    setLeaving(true);
    try {
      await api.post("/auth/logout");
    } catch {
      /* the session may already be gone; leave anyway */
    }
    clearAuth();
    clearBlock();
    setLeaving(false);
    window.location.assign("/login");
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-brand-950 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="account-block-title"
      aria-describedby="account-block-message"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
        <p className="text-caption font-medium uppercase tracking-wide text-slate-500">Account notice</p>
        <h1 id="account-block-title" className="mt-2 text-display font-display text-slate-900">
          {block.title}
        </h1>
        <p id="account-block-message" className="mt-3 text-sm text-slate-700">
          {block.message}
        </p>
        <p className="mt-4 text-caption text-slate-500">
          Reference code: <span className="font-mono">{block.code}</span>
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={() => window.location.reload()}>Try again</Button>
          <Button variant="secondary" onClick={signOut} loading={leaving}>
            Sign out
          </Button>
        </div>
      </div>
    </div>
  );
}

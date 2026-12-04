/**
 * Says that a screen is showing a saved copy rather than live data.
 *
 * The screens that can open without a connection all need this, and it must
 * never be ambiguous about which it is: the timestamp is the moment the copy was
 * taken, not the moment the screen was opened.
 */
interface OfflineNoticeProps {
  /** What is being shown, e.g. "the register" or "assessment events". */
  what: string;
  /** When the copy was saved, as an ISO timestamp. */
  cachedAt: string | null;
  /** Overrides the default sentence about what happens to new work. */
  note?: string;
}

export default function OfflineNotice({ what, cachedAt, note }: OfflineNoticeProps) {
  return (
    <div
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
    >
      Offline — showing {what} saved{" "}
      {cachedAt ? new Date(cachedAt).toLocaleString() : "earlier"}.{" "}
      {note ?? "Changes you make are kept on this device and sync when the connection returns."}
    </div>
  );
}

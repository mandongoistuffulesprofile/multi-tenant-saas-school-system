/**
 * One place that turns a stored enum into words a person reads.
 *
 * The database and the API speak in codes: `status_inactive`, `PARTIALLY_PAID`,
 * `past_due`. Rendering those directly (which several tables still do) shows
 * underscores and shouting capitals to a head teacher. This module is the
 * boundary: every status label in the UI goes through `formatStatus`.
 *
 * Missing codes are not hidden. They fall back to Title Case and log once, so a
 * gap in the dictionary is visible to the team instead of shipping as
 * `some_new_state` in a badge.
 */

/** Domain dictionaries. Add an entry when the backend adds a code. */
const DICTIONARIES: Record<string, Record<string, string>> = {
  learner: {
    ACTIVE: "Active",
    INACTIVE: "Inactive",
    TRANSFERRED: "Transferred",
    GRADUATED: "Graduated",
    SUSPENDED: "Suspended",
    TERMINATED: "Terminated",
  },
  tenant: {
    TRIAL: "Trial",
    ACTIVE: "Active",
    PAST_DUE: "Past Due",
    SUSPENDED: "Suspended",
    CANCELLED: "Cancelled",
  },
  invoice: {
    DRAFT: "Draft",
    OUTSTANDING: "Outstanding",
    PARTIALLY_PAID: "Partially Paid",
    PAID: "Paid",
    OVERDUE: "Overdue",
    VOID: "Void",
  },
  payment: {
    PENDING: "Pending",
    COMPLETED: "Completed",
    ALLOCATED: "Allocated",
    SUSPENSE: "Needs Review",
    FAILED: "Failed",
    REVERSED: "Reversed",
  },
  message: {
    QUEUED: "Queued",
    SENDING: "Sending",
    SENT: "Sent",
    DELIVERED: "Delivered",
    READ: "Read",
    FAILED: "Failed",
  },
  attendance: {
    PRESENT: "Present",
    ABSENT: "Absent",
    LATE: "Late",
    EXCUSED: "Excused",
  },
  generic: {
    PRESENT: "Present",
    ABSENT: "Absent",
    LATE: "Late",
    EXCUSED: "Excused",
    PUBLISHED: "Published",
    HEALTHY: "Healthy",
    DEGRADED: "Degraded",
    ACTIVE: "Active",
    INACTIVE: "Inactive",
    PENDING: "Pending",
    IN_PROGRESS: "In Progress",
    COMPLETED: "Completed",
    RESOLVED: "Resolved",
    REJECTED: "Rejected",
    CANCELLED: "Cancelled",
    DRAFT: "Draft",
    OPEN: "Open",
    CLOSED: "Closed",
  },
};

export type StatusDomain = keyof typeof DICTIONARIES;

/** Codes already reported, so a table with 500 rows logs once. */
const reported = new Set<string>();

/** `some_new_state` -> `Some New State`. Never returns an underscore. */
export function titleCaseCode(code: string): string {
  return code
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Formats a status code for display. `formatStatus("partially_paid", "invoice")`
 * returns "Partially Paid".
 */
export function formatStatus(code: string | null | undefined, domain: StatusDomain = "generic"): string {
  if (code === null || code === undefined) return "—";
  const key = String(code).trim().toUpperCase();
  if (!key) return "—";

  const label = DICTIONARIES[domain]?.[key];
  if (label) return label;

  if (!reported.has(`${domain}:${key}`)) {
    reported.add(`${domain}:${key}`);
    if (typeof console !== "undefined") {
      console.warn(`[status] no ${domain} label for "${code}"; using a fallback.`);
    }
  }
  return titleCaseCode(key);
}

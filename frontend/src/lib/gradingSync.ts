/**
 * Per-cell sync state for the marks grid.
 *
 * A teacher marking 60 learners on a dead connection needs to know which taps
 * are still only on this device and which have reached the server. That state
 * comes from the local assessment rows (`state` is written by
 * recordOfflineAssessment and flipped by the background sync), so it survives a
 * reload instead of being invented by the page.
 *
 * The functions here are pure so the mapping can be tested without IndexedDB.
 */

export type CellSyncState = "pending" | "syncing" | "synced" | "failed";

/** One row as stored in the `assessment_results` store. */
export interface StoredResultLike {
  id?: string;
  state?: string;
  payload?: {
    learner_id?: string;
    sub_strand_id?: string;
  };
}

/** The grid keys a cell by learner and sub-strand, not by event. */
export function cellKey(learnerId: string, subStrandId: string): string {
  return `${learnerId}|${subStrandId}`;
}

/**
 * A local row with no state label is treated as pending: saying "saved" about
 * data whose delivery is unknown is the one answer this must not invent.
 */
export function stateFromRecord(record: { state?: string }): CellSyncState {
  switch (record.state) {
    case "synced":
      return "synced";
    case "conflict":
      return "failed";
    case "pending":
    default:
      return "pending";
  }
}

/** Builds the cell → state map from the rows read back off the device. */
export function cellStatesFromRecords(
  records: StoredResultLike[],
): Record<string, CellSyncState> {
  const states: Record<string, CellSyncState> = {};
  for (const record of records) {
    const learnerId = record.payload?.learner_id;
    if (!learnerId) continue;
    const subStrandId = record.payload?.sub_strand_id ?? "";
    states[cellKey(learnerId, subStrandId)] = stateFromRecord(record);
  }
  return states;
}

/** Counts cells by state, for the header summary. */
export function summariseCellStates(
  states: Record<string, CellSyncState>,
): Record<CellSyncState, number> {
  const summary: Record<CellSyncState, number> = { pending: 0, syncing: 0, synced: 0, failed: 0 };
  for (const state of Object.values(states)) {
    summary[state] += 1;
  }
  return summary;
}

/** Label and tone for one cell's state. Null means "nothing to say". */
export function cellStateLabel(state: CellSyncState | undefined): { text: string; tone: string } | null {
  switch (state) {
    case "pending":
      return { text: "waiting", tone: "text-amber-700" };
    case "syncing":
      return { text: "syncing", tone: "text-blue-700" };
    case "synced":
      return { text: "saved", tone: "text-kenyan-green" };
    case "failed":
      return { text: "needs attention", tone: "text-red-700" };
    default:
      return null;
  }
}

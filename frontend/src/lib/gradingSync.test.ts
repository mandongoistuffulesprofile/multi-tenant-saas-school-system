import { describe, expect, it } from "vitest";
import {
  cellKey,
  cellStateLabel,
  cellStatesFromRecords,
  stateFromRecord,
  summariseCellStates,
} from "./gradingSync";

describe("marks grid sync state", () => {
  it("keys a cell by learner and sub-strand", () => {
    expect(cellKey("learner-1", "sub-1")).toBe("learner-1|sub-1");
  });

  it("treats an unlabelled local row as waiting, not saved", () => {
    expect(stateFromRecord({})).toBe("pending");
    expect(stateFromRecord({ state: "pending" })).toBe("pending");
    expect(stateFromRecord({ state: "synced" })).toBe("synced");
    expect(stateFromRecord({ state: "conflict" })).toBe("failed");
  });

  it("reads state from the rows stored on the device", () => {
    const states = cellStatesFromRecords([
      { id: "a", state: "synced", payload: { learner_id: "l-1", sub_strand_id: "s-1" } },
      { id: "b", state: "pending", payload: { learner_id: "l-2", sub_strand_id: "s-1" } },
      { id: "c", state: "conflict", payload: { learner_id: "l-3", sub_strand_id: "s-1" } },
      // A row with no learner is stale or corrupt and must not create a cell.
      { id: "d", state: "pending", payload: {} },
    ]);

    expect(states).toEqual({
      "l-1|s-1": "synced",
      "l-2|s-1": "pending",
      "l-3|s-1": "failed",
    });
  });

  it("summarises what is waiting, saving and delivered", () => {
    const summary = summariseCellStates({
      "l-1|s-1": "synced",
      "l-2|s-1": "pending",
      "l-3|s-1": "pending",
      "l-4|s-1": "failed",
    });

    expect(summary).toEqual({ pending: 2, syncing: 0, synced: 1, failed: 1 });
  });

  it("names each state for the cell, and says nothing when ungraded", () => {
    expect(cellStateLabel("pending")?.text).toBe("waiting");
    expect(cellStateLabel("synced")?.text).toBe("saved");
    expect(cellStateLabel("failed")?.text).toBe("needs attention");
    expect(cellStateLabel(undefined)).toBeNull();
  });
});

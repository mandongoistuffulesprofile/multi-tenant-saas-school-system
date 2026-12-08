import { describe, expect, it } from "vitest";
import { dismiss, subscribe, subscribeDismiss, toast } from "./toast";

const collect = () => {
  const seen: unknown[] = [];
  const off = subscribe((t) => seen.push(t));
  return { seen, off };
};

describe("toast", () => {
  it("sends dismissals on a separate channel", () => {
    const { seen, off } = collect();
    let dismissed: string[] = [];
    const offDismiss = subscribeDismiss((id) => {
      dismissed.push(id);
    });

    toast("Saved");
    expect(seen).toHaveLength(1);

    dismiss("1");
    // The dismissal reaches the receiver as an event, never as a toast.
    expect(dismissed).toEqual(["1"]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty("duration", 0);
    off();
    offDismiss();
  });

});

import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadCsv, toCsv } from "./csv";

describe("csv", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("quotes commas, quotes and newlines so a cell cannot break the row", () => {
    const csv = toCsv(
      ["Name", "Note"],
      [
        ['Kitui, Central', 'He said "pay now"'],
        ["Mwingi", "line one\nline two"],
      ],
    );

    const lines = csv.split("\n");
    expect(lines[0]).toBe('"Name","Note"');
    expect(csv).toContain('"Kitui, Central","He said ""pay now"""');
    expect(csv).toContain('"line one');
  });

  it("writes an empty cell for missing values instead of the word undefined", () => {
    expect(toCsv(["Amount"], [[null], [undefined]])).toBe('"Amount"\n""\n""');
  });

  it("offers the file as a download and releases the object URL", () => {
    const create = vi.fn(() => "blob:csv");
    const revoke = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    downloadCsv("payments.csv", ["Ref"], [["QHK-1"]]);

    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith("blob:csv");
  });
});

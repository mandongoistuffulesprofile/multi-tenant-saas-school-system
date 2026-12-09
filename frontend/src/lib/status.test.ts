import { describe, expect, it } from "vitest";
import { formatStatus, titleCaseCode } from "./status";

describe("formatStatus", () => {
  it("uses the domain dictionary", () => {
    expect(formatStatus("partially_paid", "invoice")).toBe("Partially Paid");
    expect(formatStatus("PAST_DUE", "tenant")).toBe("Past Due");
    expect(formatStatus("SUSPENSE", "payment")).toBe("Needs Review");
  });

  it("accepts the exact codes the API returns today", () => {
    expect(formatStatus("ACTIVE")).toBe("Active");
    expect(formatStatus("OUTSTANDING", "invoice")).toBe("Outstanding");
  });

  it("never renders an underscore", () => {
    const label = formatStatus("brand_new_state");
    expect(label).toBe("Brand New State");
    expect(label).not.toContain("_");
  });

  it("handles empty values as a dash, not an empty badge", () => {
    expect(formatStatus("")).toBe("—");
    expect(formatStatus(null)).toBe("—");
    expect(formatStatus(undefined)).toBe("—");
  });

  it("title cases a raw code", () => {
    expect(titleCaseCode("status_inactive")).toBe("Status Inactive");
    expect(titleCaseCode("fee__structure")).toBe("Fee Structure");
  });
});

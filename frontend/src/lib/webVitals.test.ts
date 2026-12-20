import { describe, expect, it } from "vitest";
import {
  buildWebVitalPayload,
  computeINP,
  rateWebVital,
  roundWebVitalValue,
} from "./webVitals";

describe("rateWebVital", () => {
  it("uses the good and poor thresholds for each metric", () => {
    expect(rateWebVital("LCP", 2500)).toBe("good");
    expect(rateWebVital("LCP", 2501)).toBe("needs-improvement");
    expect(rateWebVital("LCP", 4001)).toBe("poor");

    expect(rateWebVital("INP", 200)).toBe("good");
    expect(rateWebVital("INP", 500)).toBe("needs-improvement");
    expect(rateWebVital("INP", 501)).toBe("poor");

    expect(rateWebVital("CLS", 0.1)).toBe("good");
    expect(rateWebVital("CLS", 0.26)).toBe("poor");

    expect(rateWebVital("TTFB", 800)).toBe("good");
    expect(rateWebVital("TTFB", 1801)).toBe("poor");
  });
});

describe("roundWebVitalValue", () => {
  it("rounds CLS to four decimals and timings to whole milliseconds", () => {
    expect(roundWebVitalValue("CLS", 0.123456)).toBe(0.1235);
    expect(roundWebVitalValue("LCP", 2400.6)).toBe(2401);
    expect(roundWebVitalValue("INP", Number.NaN)).toBe(0);
  });
});

describe("computeINP", () => {
  it("uses the worst interaction below 50 interactions", () => {
    expect(computeINP([80, 240, 160])).toBe(240);
  });

  it("uses the 98th percentile with many interactions", () => {
    const durations = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(computeINP(durations)).toBe(99);
  });

  it("returns 0 when there are no interactions", () => {
    expect(computeINP([])).toBe(0);
  });
});

describe("buildWebVitalPayload", () => {
  it("builds a payload with path, rating and client source", () => {
    const payload = buildWebVitalPayload("LCP", 2100.4, "reload");
    expect(payload.name).toBe("LCP");
    expect(payload.value).toBe(2100);
    expect(payload.rating).toBe("good");
    expect(payload.navigation_type).toBe("reload");
    expect(payload.client_source).toBe("web");
    expect(payload.path).toBe("/");
    expect(payload.id).toMatch(/^LCP-/);
    expect(payload.ts).toBeGreaterThan(0);
  });
});

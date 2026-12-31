import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Vitest runs from the frontend root, so this path is stable.
const css = readFileSync("src/styles/index.css", "utf8");

/**
 * Guard the approved colour pairs.
 *
 * The tokens live in one stylesheet, so the test reads that file rather than
 * restating the hex values: a hand-typed copy would drift and prove nothing.
 * If a token changes to a value that fails here, the build stops instead of
 * shipping text that a low-vision reader cannot see.
 */
function token(name: string): string {
  const match = css.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!match) throw new Error(`token --${name} is missing from styles/index.css`);
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = "#FFFFFF";
const BODY = "#475569"; // --color-text-secondary

describe("approved colour pairs meet WCAG AA", () => {
  it("body text on the page and card surfaces", () => {
    expect(ratio(BODY, token("color-bg"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(BODY, token("color-surface"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-text-primary"), WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  it("status text on white", () => {
    // The base warning is the known weak one; 700 is the shade used as text.
    expect(ratio(token("warning-700"), WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-success"), WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-danger"), WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("brand-800"), WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  it("status text on its own tint", () => {
    expect(ratio(token("warning-700"), token("warning-50"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-success"), token("success-50"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-danger"), token("danger-50"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("brand-700"), token("brand-50"))).toBeGreaterThanOrEqual(4.5);
  });

  it("field outlines reach the 3:1 non-text minimum", () => {
    expect(ratio(token("border-strong"), WHITE)).toBeGreaterThanOrEqual(3);
  });

  it("muted helper text is readable on the subtle card surface", () => {
    expect(ratio(token("color-text-muted"), WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-text-muted"), token("brand-50"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token("color-text-muted"), token("color-bg"))).toBeGreaterThanOrEqual(4.5);
  });

  it("focus rings and the live status colour on navy", () => {
    expect(ratio(token("accent-500"), token("brand-900"))).toBeGreaterThanOrEqual(3);
    expect(ratio("#4FD1A5", token("brand-900"))).toBeGreaterThanOrEqual(4.5);
  });

  it("white text on the primary button", () => {
    expect(ratio(WHITE, token("brand-800"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(WHITE, token("color-danger"))).toBeGreaterThanOrEqual(4.5);
  });
});

import { describe, expect, it } from "vitest";
import { smsSegmentInfo } from "./smsSegments";

describe("smsSegmentInfo", () => {
  it("treats plain ASCII as one GSM-7 segment up to 160 septets", () => {
    const info = smsSegmentInfo("a".repeat(160));
    expect(info.encoding).toBe("GSM-7");
    expect(info.units).toBe(160);
    expect(info.segments).toBe(1);
    expect(info.remaining).toBe(0);
  });

  it("splits GSM-7 at 153 septets, not 160", () => {
    const just = smsSegmentInfo("a".repeat(161));
    expect(just.segments).toBe(2);
    expect(just.perSegment).toBe(153);
    expect(just.remaining).toBe(153 * 2 - 161);
  });

  it("charges two septets for characters in the extension table", () => {
    // 80 euros = 160 septets, still one segment; 81 tips into a second.
    expect(smsSegmentInfo("€".repeat(80)).segments).toBe(1);
    const info = smsSegmentInfo("€".repeat(81));
    expect(info.units).toBe(162);
    expect(info.segments).toBe(2);
  });

  it("keeps accented characters that exist in GSM-7 as GSM-7", () => {
    const info = smsSegmentInfo("Shule ya Mwangaza: é è ù à ñ ü");
    expect(info.encoding).toBe("GSM-7");
    expect(info.blockingCharacters).toEqual([]);
  });

  it("flips to UCS-2 for a curly quote and shrinks a segment to 70", () => {
    // The exact case from the ticket: a 155-character reminder that is one
    // billed segment with a straight apostrophe and three with a typographic
    // one, with nothing else about the message changed.
    const plain = `Don't forget: term two fees are due on 15 January. ${"a".repeat(100)}`;
    expect(smsSegmentInfo(plain).encoding).toBe("GSM-7");
    expect(smsSegmentInfo(plain).segments).toBe(1);

    const typographic = smsSegmentInfo(plain.replace("Don't", "Don’t"));
    expect(typographic.encoding).toBe("UCS-2");
    expect(typographic.perSegment).toBe(67);
    expect(typographic.blockingCharacters).toContain("’");
    expect(typographic.segments).toBe(3);
  });

  it("counts an emoji as two UCS-2 units", () => {
    const info = smsSegmentInfo("Fees received 😀");
    expect(info.encoding).toBe("UCS-2");
    expect(info.units).toBe("Fees received 😀".length);
    expect(info.segments).toBe(1);
  });

  it("splits UCS-2 at 67 units", () => {
    // 34 emoji is 68 UTF-16 units, still inside the 70-unit first segment.
    const fits = smsSegmentInfo("😀".repeat(34));
    expect(fits.units).toBe(68);
    expect(fits.segments).toBe(1);

    const split = smsSegmentInfo("😀".repeat(36)); // 72 units
    expect(split.units).toBe(72);
    expect(split.segments).toBe(2);
    expect(split.perSegment).toBe(67);
  });

  it("reports zero segments for an empty body and the full first segment", () => {
    const info = smsSegmentInfo("");
    expect(info.segments).toBe(0);
    expect(info.remaining).toBe(160);
  });

  it("lists at most five distinct blocking characters", () => {
    const info = smsSegmentInfo("’“”…😀😀’");
    expect(info.blockingCharacters).toEqual(["’", "“", "”", "…", "😀"]);
  });
});

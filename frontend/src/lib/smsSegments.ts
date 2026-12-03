/**
 * SMS segment arithmetic for the Kenyan gateway.
 *
 * A message is billed and delivered in segments, and which alphabet it uses
 * decides how much each segment holds:
 *
 *   GSM-7  160 septets on its own, 153 when split (7 are lost to the UDH)
 *   UCS-2   70 units on its own,   67 when split (the UDH costs 3 code units)
 *
 * One character can flip the whole message: a curly quote or an emoji is not in
 * the GSM-7 table, so a 150-character reminder that fits in one segment becomes
 * three, and the school is charged three times per guardian. That is why this
 * is computed from the actual characters rather than from `body.length`.
 */

/** GSM 03.38 default alphabet. */
const GSM7_BASIC = new Set(
  Array.from(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\u001bÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
      "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
  ),
);

/** GSM 03.38 extension table: each of these costs two septets, not one. */
const GSM7_EXTENDED = new Set(Array.from("\f^{}\\[~]|€"));

export type SmsEncoding = "GSM-7" | "UCS-2";

export interface SmsSegmentInfo {
  encoding: SmsEncoding;
  /** Septets for GSM-7 (extension characters count twice), UTF-16 units for UCS-2. */
  units: number;
  segments: number;
  /** Capacity of the segment the caret is currently in. */
  perSegment: number;
  /** Units left in that segment before another one starts. */
  remaining: number;
  /** Characters that forced UCS-2, in the order they first appear. */
  blockingCharacters: string[];
}

export function smsSegmentInfo(text: string): SmsSegmentInfo {
  const chars = Array.from(text);
  const blockingCharacters: string[] = [];
  let septets = 0;
  let gsm7 = true;

  for (const char of chars) {
    if (GSM7_BASIC.has(char)) {
      septets += 1;
    } else if (GSM7_EXTENDED.has(char)) {
      septets += 2;
    } else {
      gsm7 = false;
      if (blockingCharacters.length < 5 && !blockingCharacters.includes(char)) {
        blockingCharacters.push(char);
      }
    }
  }

  const encoding: SmsEncoding = gsm7 ? "GSM-7" : "UCS-2";
  // UCS-2 counts UTF-16 code units, so an emoji (a surrogate pair) is two.
  const units = gsm7 ? septets : text.length;
  const single = gsm7 ? 160 : 70;
  const concatenated = gsm7 ? 153 : 67;

  const segments = units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / concatenated);
  const perSegment = segments > 1 ? concatenated : single;
  const remaining = segments === 0 ? single : segments * perSegment - units;

  return { encoding, units, segments, perSegment, remaining, blockingCharacters };
}

/**
 * Field Core Web Vitals collection (real users, not lab tests).
 *
 * Measures the Core Web Vitals with PerformanceObserver and sends one small
 * JSON sample per metric to the API, which records it in Prometheus
 * histograms. No cookies and no personal data are sent: the payload holds the
 * metric name, value, rating, an opaque sample id, the pathname, the
 * navigation type and whether the app runs as an installed PWA.
 */
import { getClientSource } from "./clientSource";

export type WebVitalName = "CLS" | "FCP" | "INP" | "LCP" | "TTFB";
export type WebVitalRating = "good" | "needs-improvement" | "poor";
export type WebVitalNavigationType =
  | "navigate"
  | "reload"
  | "back-forward"
  | "back-forward-cache"
  | "prerender";

export interface WebVitalPayload {
  name: WebVitalName;
  value: number;
  rating: WebVitalRating;
  id: string;
  path: string;
  navigation_type: WebVitalNavigationType;
  client_source: string;
  ts: number;
}

const DEFAULT_ENDPOINT = "/api/v1/web-vitals";

// Good / poor thresholds from web.dev. Values at or below `good` rate good;
// values above `poor` rate poor.
const THRESHOLDS: Record<WebVitalName, { good: number; poor: number }> = {
  LCP: { good: 2500, poor: 4000 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  FCP: { good: 1800, poor: 3000 },
  TTFB: { good: 800, poor: 1800 },
};

export function rateWebVital(name: WebVitalName, value: number): WebVitalRating {
  const limit = THRESHOLDS[name];
  if (value <= limit.good) return "good";
  if (value > limit.poor) return "poor";
  return "needs-improvement";
}

export function roundWebVitalValue(name: WebVitalName, value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (name === "CLS") return Math.round(value * 10000) / 10000;
  return Math.round(value);
}

// INP for pages with fewer than 50 interactions is the worst interaction;
// above that it is the 98th percentile of interaction latencies.
export function computeINP(durations: Iterable<number>): number {
  const sorted = [...durations].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  if (sorted.length < 50) return sorted[sorted.length - 1];
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98));
  return sorted[index];
}

let sampleSeq = 0;

function nextSampleId(name: WebVitalName): string {
  sampleSeq += 1;
  return `${name}-${sampleSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

function currentPath(): string {
  try {
    return (window.location.pathname || "/").slice(0, 200);
  } catch {
    return "/";
  }
}

function getNavigationType(): WebVitalNavigationType {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    switch (nav?.type) {
      case "reload":
        return "reload";
      case "back_forward":
        return "back-forward";
      case "prerender":
        return "prerender";
      default:
        return "navigate";
    }
  } catch {
    return "navigate";
  }
}

export function buildWebVitalPayload(
  name: WebVitalName,
  rawValue: number,
  navigationType: WebVitalNavigationType = getNavigationType()
): WebVitalPayload {
  const value = roundWebVitalValue(name, rawValue);
  return {
    name,
    value,
    rating: rateWebVital(name, value),
    id: nextSampleId(name),
    path: currentPath(),
    navigation_type: navigationType,
    client_source: getClientSource(),
    ts: Date.now(),
  };
}

function vitalsEndpoint(): string {
  const env = import.meta.env as ImportMetaEnv & {
    VITE_WEB_VITALS_ENDPOINT?: string;
  };
  const configured = env.VITE_WEB_VITALS_ENDPOINT?.trim();
  if (configured === "") return "";
  return configured || DEFAULT_ENDPOINT;
}

function send(payload: WebVitalPayload): void {
  const url = vitalsEndpoint();
  if (!url || typeof fetch !== "function") return;
  try {
    // credentials: "omit" keeps session cookies (and the CSRF check) out of
    // this background measurement call.
    void fetch(url, {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Measurement must never break the app.
  }
}

type ObserveOptions = PerformanceObserverInit & { durationThreshold?: number };

export function initWebVitals(): void {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof PerformanceObserver === "undefined"
  ) {
    return;
  }

  const supported = new Set<string>(PerformanceObserver.supportedEntryTypes || []);
  const reported = new Set<WebVitalName>();
  const navigationType = getNavigationType();

  function report(name: WebVitalName, rawValue: number) {
    if (reported.has(name)) return;
    const value = roundWebVitalValue(name, rawValue);
    reported.add(name);
    send(buildWebVitalPayload(name, value, navigationType));
  }

  function observe(
    type: string,
    callback: (entries: PerformanceEntry[]) => void,
    options: ObserveOptions = {}
  ): boolean {
    if (!supported.has(type)) return false;
    try {
      const observer = new PerformanceObserver((list) => callback(list.getEntries()));
      observer.observe({ type, buffered: true, ...options } as PerformanceObserverInit);
      return true;
    } catch {
      return false;
    }
  }

  // TTFB comes from the Navigation Timing entry.
  try {
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav && nav.responseStart > 0) {
      report("TTFB", Math.max(0, nav.responseStart - nav.startTime));
    }
  } catch {
    // Navigation Timing unavailable.
  }

  // FCP: first-contentful-paint paint entry.
  let reportedFCP = false;
  const reportFCP = (startTime: number) => {
    if (reportedFCP) return;
    reportedFCP = true;
    report("FCP", startTime);
  };
  if (
    !observe("paint", (entries) => {
      for (const entry of entries) {
        if (entry.name === "first-contentful-paint") reportFCP(entry.startTime);
      }
    })
  ) {
    try {
      const paint = performance
        .getEntriesByType("paint")
        .find((entry) => entry.name === "first-contentful-paint");
      if (paint) reportFCP(paint.startTime);
    } catch {
      // Paint Timing unavailable.
    }
  }

  // LCP: keep the last entry; report when the page is hidden.
  let lcpValue = 0;
  observe("largest-contentful-paint", (entries) => {
    const last = entries[entries.length - 1] as
      | (PerformanceEntry & { renderTime?: number })
      | undefined;
    if (!last) return;
    const value = last.startTime || last.renderTime || 0;
    if (value > 0) lcpValue = value;
  });

  // CLS: largest session window (gap under 1 s, window under 5 s), ignoring
  // shifts that happen shortly after user input.
  let clsValue = 0;
  let clsWindowValue = 0;
  let clsWindowStart = 0;
  let clsLastEntry = 0;
  const tracksCLS = observe("layout-shift", (entries) => {
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & {
        value?: number;
        hadRecentInput?: boolean;
      };
      if (shift.hadRecentInput) continue;
      const value = shift.value ?? 0;
      const at = shift.startTime;
      if (
        clsWindowValue > 0 &&
        (at - clsLastEntry >= 1000 || at - clsWindowStart >= 5000)
      ) {
        clsWindowValue = 0;
      }
      if (clsWindowValue === 0) clsWindowStart = at;
      clsLastEntry = at;
      clsWindowValue += value;
      if (clsWindowValue > clsValue) clsValue = clsWindowValue;
    }
  });

  // INP: worst duration per interaction id, reported when the page is hidden.
  const interactionDurations = new Map<number, number>();
  observe(
    "event",
    (entries) => {
      for (const entry of entries) {
        const event = entry as PerformanceEntry & {
          interactionId?: number;
          duration: number;
        };
        const id = event.interactionId ?? 0;
        if (id <= 0) continue;
        const previous = interactionDurations.get(id) ?? 0;
        if (event.duration > previous) {
          interactionDurations.set(id, event.duration);
        }
      }
    },
    { durationThreshold: 40 }
  );

  // LCP, CLS and INP are only final when the page is hidden or unloaded.
  function finalize() {
    if (lcpValue > 0) report("LCP", lcpValue);
    if (tracksCLS) report("CLS", clsValue);
    if (interactionDurations.size > 0) {
      report("INP", computeINP(interactionDurations.values()));
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") finalize();
  });
  window.addEventListener("pagehide", finalize);
}

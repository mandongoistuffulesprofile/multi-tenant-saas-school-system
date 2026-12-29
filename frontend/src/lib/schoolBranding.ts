export interface SchoolHostInfo {
  school_name: string;
  subdomain: string;
  status: string;
  primary_color?: string;
  logo_url?: string;
  logo_ref?: string;
  favicon_ref?: string;
  read_only?: boolean;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_PRIMARY = "#16283A";
const API_BASE = (import.meta as any).env?.VITE_API_BASE || "/api/v1";

function safeImageRef(ref?: string | null): string {
  const text = (ref || "").trim();
  if (!text) return "";
  const lower = text.toLowerCase();
  if (lower.startsWith("data:image/") || lower.startsWith("https://") || lower.startsWith("http://") || text.startsWith("/")) {
    return text;
  }
  return "";
}

function setMeta(selector: string, value: string): void {
  const meta = document.querySelector<HTMLMetaElement>(selector);
  if (meta) meta.setAttribute("content", value);
}

/**
 * Applies a school's public identity before the app paints:
 *   - one primary colour, validated on the server against white contrast
 *   - school name and logo in the title, home-screen metadata and web manifest
 *   - the school-specific manifest URL so Android/iPhone install the school app
 * The base Termly palette is unchanged when a school has the default colour.
 */
export function applySchoolBranding(info: SchoolHostInfo): void {
  if (typeof document === "undefined") return;
  const color = HEX_COLOR.test(info.primary_color || "") ? (info.primary_color as string) : DEFAULT_PRIMARY;
  const name = (info.school_name || "").trim() || "Termly";
  const root = document.documentElement;
  root.style.setProperty("--school-primary", color);

  setMeta('meta[name="theme-color"]', color);
  setMeta('meta[name="apple-mobile-web-app-title"]', name);
  document.title = `${name} — Termly`;

  const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (description) {
    description.setAttribute(
      "content",
      `${name} school portal on Termly. Sign in for attendance, CBC assessment, fees and reports.`,
    );
  }

  const logo = safeImageRef(info.logo_url || info.logo_ref);
  const favicon = safeImageRef(info.favicon_ref);
  if (favicon) {
    const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (iconLink) iconLink.setAttribute("href", favicon);
    const shortcut = document.querySelector<HTMLLinkElement>('link[rel="shortcut icon"]');
    if (shortcut) shortcut.setAttribute("href", favicon);
  }
  if (logo && !logo.toLowerCase().includes("svg")) {
    const appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (appleIcon) appleIcon.setAttribute("href", logo);
  }

  // Serve the school-branded manifest from the API on this school host. The
  // static manifest stays the fallback for the landing and admin hosts.
  const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifestLink) {
    const base = API_BASE.replace(/\/$/, "");
    manifestLink.setAttribute("href", `${base}/auth/school-host/manifest`);
  }
}

/** Build the same manifest shape in memory (used by tests and offline fallback). */
export function buildSchoolManifest(info: SchoolHostInfo): Record<string, unknown> {
  const color = HEX_COLOR.test(info.primary_color || "") ? (info.primary_color as string) : DEFAULT_PRIMARY;
  const name = (info.school_name || "").trim() || "Termly";
  const logo = safeImageRef(info.logo_url || info.logo_ref);
  const icons: Array<Record<string, string>> = [];
  if (logo) {
    const type = logo.toLowerCase().includes("svg")
      ? "image/svg+xml"
      : logo.toLowerCase().includes("webp")
        ? "image/webp"
        : logo.toLowerCase().includes("jpeg") || logo.toLowerCase().includes("jpg")
          ? "image/jpeg"
          : "image/png";
    icons.push({ src: logo, sizes: "any", type, purpose: "any" });
  }
  icons.push(
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
    { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  );
  return {
    id: "/",
    name,
    short_name: name,
    description: `${name} on Termly: attendance, CBC assessment, fees and reports.`,
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    background_color: "#F4F6F9",
    theme_color: color,
    icons,
  };
}

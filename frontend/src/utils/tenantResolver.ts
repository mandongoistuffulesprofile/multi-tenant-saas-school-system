import { platformDomain } from "../lib/platformDomain";

// Hosts that are the platform itself, not a school workspace.
const RESERVED_LABELS = new Set(["www", "app", "api", "admin", "platform", "static", "platform-ops"]);

/**
 * The school a visitor is on, taken from the address they opened.
 *
 * Each school is served from "<subdomain>.<platform domain>", so a parent at
 * "kitui-central.example.co.ke" should not have to type the school code. The
 * old version guessed from the number of labels, which also treated the apex
 * "shule.example.co.ke" as the school "shule".
 */
export function getActiveTenantSubdomain(
  hostname: string = typeof window === "undefined" ? "" : window.location.hostname,
  search: string = typeof window === "undefined" ? "" : window.location.search,
): string {
  const host = hostname.trim().toLowerCase();
  if (!host) return "";

  // Local development: the school is chosen with ?tenant=<code>.
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return new URLSearchParams(search).get("tenant")?.trim().toLowerCase() || "";
  }

  const suffix = "." + platformDomain;
  if (!host.endsWith(suffix)) return "";

  const label = host.slice(0, -suffix.length);
  if (!label || label.includes(".") || RESERVED_LABELS.has(label)) return "";
  return label;
}

/**
 * The school label when the page is on a real school subdomain. Localhost
 * keeps returning nothing even with ?tenant=, because that is a development
 * switch, not a school address the API can check.
 */
export function getSchoolHostLabel(
  hostname: string = typeof window === "undefined" ? "" : window.location.hostname,
): string {
  const host = hostname.trim().toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return "";
  }
  return getActiveTenantSubdomain(host, "");
}

/**
 * True for service labels under the platform domain that are not the admin
 * console host (www, app, api, platform, static, platform-ops). Those addresses
 * are reserved and must show not found, never a school or platform login.
 */
export function isReservedNonAdminHost(
  hostname: string = typeof window === "undefined" ? "" : window.location.hostname,
): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return false;
  }
  const suffix = "." + platformDomain;
  if (!host.endsWith(suffix)) return false;
  const label = host.slice(0, -suffix.length);
  return label !== "" && !label.includes(".") && label !== "admin" && RESERVED_LABELS.has(label);
}

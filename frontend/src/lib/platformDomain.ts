// Schools are served from their own subdomain of the platform domain, for
// example "kitui-central.<platform domain>". The domain is a deployment choice,
// so it comes from VITE_PLATFORM_DOMAIN. Screens only show the host, but a
// hardcoded domain would show a school the wrong address after a move.
const PLATFORM_DOMAIN =
  (import.meta.env.VITE_PLATFORM_DOMAIN as string | undefined)?.trim().toLowerCase() || "termly.co.ke";

export const platformDomain = PLATFORM_DOMAIN;

/** The separate host that serves the platform admin console. */
export const adminHost =
  (import.meta.env.VITE_ADMIN_HOST as string | undefined)?.trim().toLowerCase() || `admin.${PLATFORM_DOMAIN}`;

export function isAdminHost(hostname: string = typeof window === "undefined" ? "" : window.location.hostname): boolean {
  return hostname.trim().toLowerCase() === adminHost;
}

export function isLocalHostname(hostname: string = typeof window === "undefined" ? "" : window.location.hostname): boolean {
  const host = hostname.trim().toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** The host a school signs in at: "<subdomain>.<platform domain>". */
export function schoolHost(subdomain?: string | null): string {
  const label = (subdomain || "").trim().toLowerCase();
  if (!label) return PLATFORM_DOMAIN;
  return `${label}.${PLATFORM_DOMAIN}`;
}

// Schools are served from their own subdomain of the platform domain, for
// example "kitui-central.<platform domain>". The domain is a deployment choice,
// so it comes from VITE_PLATFORM_DOMAIN. Screens only show the host, but a
// hardcoded domain would show a school the wrong address after a move.
const PLATFORM_DOMAIN =
  (import.meta.env.VITE_PLATFORM_DOMAIN as string | undefined)?.trim().toLowerCase() || "skulapp.co.ke";

export const platformDomain = PLATFORM_DOMAIN;

/** The host a school signs in at: "<subdomain>.<platform domain>". */
export function schoolHost(subdomain?: string | null): string {
  const label = (subdomain || "").trim().toLowerCase();
  if (!label) return PLATFORM_DOMAIN;
  return `${label}.${PLATFORM_DOMAIN}`;
}

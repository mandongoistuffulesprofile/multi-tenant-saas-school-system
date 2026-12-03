import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";

/**
 * Deep routes identify a record by opaque id (`/platform/tenants/9f3…/setup`),
 * which the breadcrumb can only render as "Details". A page that has loaded the
 * record knows its name, so it registers one here and the crumb upgrades itself
 * without the breadcrumb needing to fetch anything.
 *
 * Kept as a module store rather than a context so a page does not have to be
 * wrapped by its shell to participate, and so the write cannot re-render the
 * whole layout tree: only subscribers (the breadcrumb) update.
 */

const labels = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

export function setBreadcrumbLabel(path: string, label: string): () => void {
  const trimmed = label.trim();
  if (!trimmed) return () => {};
  labels.set(path, trimmed);
  emit();
  return () => {
    // Only remove if the page has not already replaced it with something else.
    if (labels.get(path) === trimmed) {
      labels.delete(path);
      emit();
    }
  };
}

export function getBreadcrumbLabel(path: string): string | undefined {
  return labels.get(path);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Current label version. Reading it is what makes the breadcrumb re-render. */
export function useBreadcrumbLabelVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

/**
 * Register the human name of the record this page is showing.
 *
 *   const { tenant } = useTenant(tenantId);
 *   useBreadcrumbLabel(tenant?.name, `/platform/tenants/${tenantId}`);
 *
 * `path` is the crumb to rename, which for a detail page is the parent path
 * holding the id — not the current pathname. Defaults to the current pathname
 * for pages whose own crumb is the opaque one.
 *
 * Call it with `undefined` while loading; the crumb keeps its fallback until a
 * name exists.
 */
export function useBreadcrumbLabel(label: string | null | undefined, path?: string) {
  const { pathname } = useLocation();
  const target = path ?? pathname;
  useEffect(() => {
    if (!label) return;
    return setBreadcrumbLabel(target, label);
  }, [target, label]);
}

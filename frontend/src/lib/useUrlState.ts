import { useCallback, useEffect, useState } from "react";

/**
 * State that also lives in the query string.
 *
 * A list view that keeps its search, sort and page only in React state cannot
 * be shared or reloaded: the recipient lands on a blank list. This hook mirrors
 * the values into the address bar with `replaceState`, so the back button still
 * walks pages instead of every keystroke, and reads them back on reload and on
 * back/forward.
 *
 * It does not use the router, so a table works the same inside and outside a
 * Router, and in tests.
 */
function readParam(key: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(key);
  } catch {
    return null;
  }
}

function writeParams(updates: Record<string, string | null>) {
  try {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === "") url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    /* storage or history blocked: the view still works, it just cannot be shared */
  }
}

export function useUrlState(
  key: string,
  initial: string,
  enabled: boolean,
): [string, (next: string) => void] {
  const [value, setValue] = useState(() => (enabled ? (readParam(key) ?? initial) : initial));

  useEffect(() => {
    if (!enabled) return;
    const onPop = () => setValue(readParam(key) ?? initial);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [key, initial, enabled]);

  const update = useCallback(
    (next: string) => {
      setValue(next);
      if (enabled) writeParams({ [key]: next });
    },
    [key, enabled],
  );

  return [value, update];
}

export function useUrlStateNumber(
  key: string,
  initial: number,
  enabled: boolean,
): [number, (next: number) => void] {
  const [raw, setRaw] = useUrlState(key, String(initial), enabled);
  const parsed = Number.parseInt(raw, 10);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : initial;
  const update = useCallback(
    (next: number) => {
      setRaw(next === initial ? "" : String(next));
    },
    [setRaw, initial],
  );
  return [value, update];
}

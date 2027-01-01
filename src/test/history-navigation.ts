import { useMemo, useSyncExternalStore } from "react";
import { vi } from "vitest";

export { router, usePathname, useRouter } from "./next-navigation";

const URL_CHANGE = "test:urlchange";

function subscribeToUrl(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(URL_CHANGE, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(URL_CHANGE, notify);
  };
}

export function useSearchParams() {
  const search = useSyncExternalStore(subscribeToUrl, () => window.location.search);
  return useMemo(() => new URLSearchParams(search), [search]);
}

/** Next syncs history.pushState/replaceState into useSearchParams; so does this. */
export function syncHistoryWithSearchParams() {
  for (const method of ["pushState", "replaceState"] as const) {
    if (vi.isMockFunction(window.history[method])) continue;
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((data, unused, url) => {
      original(data, unused, url);
      window.dispatchEvent(new Event(URL_CHANGE));
    });
  }
}

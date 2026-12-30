"use client";

import { useCallback, useSyncExternalStore } from "react";

const OTHER_DIALOG = '[role="dialog"]:not([data-slot="spotlight-content"]), [role="alertdialog"]';

/** Whether a dialog, sheet or panel other than the tour is on the screen. */
export function useDialogOpen(watching: boolean): boolean {
  const watch = useCallback(
    (onChange: () => void) => {
      if (!watching) return () => {};
      const observer = new MutationObserver(onChange);
      observer.observe(document.body, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
    [watching],
  );
  return useSyncExternalStore(
    watch,
    () => watching && document.querySelector(OTHER_DIALOG) !== null,
    () => false,
  );
}

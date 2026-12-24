"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";

/**
 * The shell-level header action (unified Bell + NotificationsSheet opener).
 * ScreenHeader shows it on the main tabs, so activity and invitations have one
 * navigation entry, and leaves it out of screens with a back arrow.
 */
export const ScreenHeaderActionsContext = createContext<ReactNode>(null);

export function useScreenHeaderActions(): ReactNode {
  return useContext(ScreenHeaderActionsContext);
}

/** How a screen goes back when the shell, not the router, knows what came before it. */
export const ScreenBackContext = createContext<(() => void) | null>(null);

export function useScreenBack(fallback?: () => void): () => void {
  const router = useRouter();
  const back = useContext(ScreenBackContext);
  return back ?? fallback ?? (() => router.back());
}

export interface ScreenRefresh {
  refreshing: boolean;
  refresh: () => void;
}

/**
 * The shell's one refresh, shared by the pull gesture and any header button
 * so both run the same sync and never overlap.
 */
export const ScreenRefreshContext = createContext<ScreenRefresh | null>(null);

export function useScreenRefresh(): ScreenRefresh | null {
  return useContext(ScreenRefreshContext);
}

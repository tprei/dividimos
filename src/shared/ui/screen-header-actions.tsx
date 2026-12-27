"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";

declare global {
  interface Navigation {
    readonly canGoBack: boolean;
  }
  interface Window {
    navigation?: Navigation;
  }
}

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

export function useLeaveScreen(home: "/" | "/app"): () => void {
  const router = useRouter();
  return () => {
    const canGoBack = window.navigation?.canGoBack ?? window.history.length > 1;
    if (canGoBack) router.back();
    else router.push(home);
  };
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

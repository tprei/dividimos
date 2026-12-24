import type { ReactNode } from "react";

/** Owns the scroll for an invite opened outside the app, where the body itself never scrolls. */
export function InvitePage({ children }: { children: ReactNode }) {
  return <main className="min-h-0 w-full flex-1 overflow-y-auto overscroll-y-contain">{children}</main>;
}

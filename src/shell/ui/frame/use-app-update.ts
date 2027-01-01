"use client";

import { useEffect, useRef } from "react";
import { hasUnansweredQuickExpense } from "@/conversations/application/quick-expense-attempts";
import { isWriting } from "@/shared/backend/rpc";
import { hasUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { allowsPullToRefresh } from "@/shell/domain/shell-routes";
import { readLiveVersion } from "@/shell/infrastructure/live-version";
import { useAppStore } from "@/store/app-store";

const ASK_AGAIN_AFTER_MS = 60_000;
/** The service worker answers the first reload with the page it saved, and only then saves the new one. */
const MAX_RELOADS = 2;
const RELOADS_KEY = "dividimos.version-reloads:";
const OPEN_OR_BUSY = '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-busy="true"]';
const FIELD = 'textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="hidden"])';

/** The top-level lists keep nothing of their own, so a reload there loses nothing unless one of these is going on. */
function losesNothing(): boolean {
  return (
    allowsPullToRefresh(window.location.pathname) &&
    !isWriting() &&
    !hasUnansweredWrites() &&
    !hasUnansweredQuickExpense() &&
    document.querySelector(OPEN_OR_BUSY) === null &&
    !document.activeElement?.matches(FIELD) &&
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELD)].every(({ value }) => value === "")
  );
}

/** Counts one more reload for this version. Says no after the last one, or when nothing would stop a loop. */
function takeReload(version: string): boolean {
  try {
    const reloads = Number(sessionStorage.getItem(RELOADS_KEY + version));
    if (reloads >= MAX_RELOADS) return false;
    sessionStorage.setItem(RELOADS_KEY + version, String(reloads + 1));
    return true;
  } catch (error) {
    if (error instanceof DOMException) return false;
    throw error;
  }
}

/**
 * Reloads an app that was left open into the version that is live. It looks when the person comes back to the app and
 * when one of their groups changes, and leaves it for the next time when they are in the middle of something.
 */
export function useAppUpdate(openingAnotherScreen: boolean): void {
  const opening = useRef(openingAnotherScreen);

  useEffect(() => {
    opening.current = openingAnotherScreen;
  }, [openingAnotherScreen]);

  useEffect(() => {
    const mine = process.env.NEXT_PUBLIC_APP_VERSION;
    if (!mine) return;
    let question = new AbortController();
    let askedAt = performance.now();

    const look = async () => {
      question.abort();
      question = new AbortController();
      askedAt = performance.now();
      const { signal } = question;
      const live = await readLiveVersion(signal);
      if (signal.aborted || live === null || live === mine || opening.current || !losesNothing()) return;
      if (takeReload(live)) window.location.reload();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void look();
      else question.abort();
    };
    const stopWatching = useAppStore.subscribe(({ groups }, before) => {
      if (groups === before.groups || document.visibilityState !== "visible") return;
      if (performance.now() - askedAt >= ASK_AGAIN_AFTER_MS) void look();
    });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      question.abort();
      stopWatching();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}

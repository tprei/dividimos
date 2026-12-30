"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { hasFinishedTour } from "@/account/infrastructure/onboarding-tour-storage";
import { useDialogOpen } from "@/account/ui/onboarding/use-dialog-open";
import {
  closeInstallPrompt,
  decodeClosedPrompts,
  readClosedPromptsText,
  watchClosedPrompts,
} from "@/shared/device/closed-prompts";
import { installHintDue } from "@/shell/domain/prompts";
import { useAppStore, type AppState } from "@/store/app-store";

/** When the first visit was last active, or RETURNING from the second one on. */
const VISIT_KEY = "dividimos.install.visit";
const RETURNING = "returning";
const NEW_VISIT_AFTER_MS = 30 * 60 * 1000;
type Visit = "first" | "returning";

export interface InstallMoment {
  visit: Visit;
  /** Start-up finished, so what else wants attention is known. */
  settled: boolean;
  /** Nothing else on the screen wants an answer. */
  free: boolean;
}

export const InstallMomentContext = createContext<InstallMoment | null>(null);

function readVisit(): Visit {
  try {
    const stored = localStorage.getItem(VISIT_KEY);
    if (stored === RETURNING) return "returning";
    return stored !== null && Date.now() - Number(stored) >= NEW_VISIT_AFTER_MS ? "returning" : "first";
  } catch {
    return "first";
  }
}

export function useInstallVisit(enabled: boolean): Visit | null {
  const [visit, setVisit] = useState<Visit | null>(null);
  if (enabled && visit === null) setVisit(readVisit());
  useEffect(() => {
    if (visit === null) return;
    const remember = () => {
      try {
        localStorage.setItem(VISIT_KEY, visit === "returning" ? RETURNING : String(Date.now()));
      } catch {
        return;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") setVisit(readVisit());
      else remember();
    };
    remember();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [visit]);
  return visit;
}

function hasSharedExpense({ groupOrder, groups, myExpenses, expenses }: AppState): boolean {
  const listed = myExpenses.ids.flatMap((id) => expenses[id] ?? []);
  return [...groupOrder.flatMap((id) => groups[id]?.recentExpenses ?? []), ...listed].some(
    (bill) => bill.status === "active" && bill.participantCount > 1,
  );
}

interface HintChance {
  accountId: string | undefined;
  /** Início itself has nothing else to ask. */
  clear: boolean;
  /** The notification row shows as soon as there are bills. */
  hasBills: boolean;
}

/** Decides once per visit to Início, so the hint never replaces or follows another prompt. */
export function useInstallHint({ accountId, clear, hasBills }: HintChance) {
  const moment = useContext(InstallMomentContext);
  const [state, setState] = useState<"waiting" | "skipped" | "showing" | "dismissed">("waiting");
  const [tourWasDone] = useState(() => accountId !== undefined && hasFinishedTour(accountId));
  const closedText = useSyncExternalStore(watchClosedPrompts, readClosedPromptsText, () => null);
  const closed = decodeClosedPrompts(closedText, accountId ?? "", true);
  const undecided = moment !== null && state === "waiting" && tourWasDone && closed.install === undefined;
  const shared = useAppStore((store) => undecided && hasSharedExpense(store));
  const showing = state === "showing";
  const dialogOpen = useDialogOpen(undecided || showing);

  if (moment === null && state === "waiting" && hasBills) setState("skipped");
  if (undecided && moment.settled) {
    if (installHintDue(closed, moment.visit === "returning", shared)) {
      setState(moment.free && clear && !dialogOpen ? "showing" : "skipped");
    } else if (hasBills) setState("skipped");
  }
  if (showing && (dialogOpen || !clear)) setState("dismissed");

  useEffect(() => {
    if (!showing) return;
    closeInstallPrompt();
    const dismiss = () => setState("dismissed");
    window.addEventListener("click", dismiss, true);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.removeEventListener("click", dismiss, true);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [showing]);

  return { showing, holdsNotifications: undecided || showing || state === "dismissed" };
}

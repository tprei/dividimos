"use client";

import { useEffect, useRef } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen } from "@/expenses/domain/bill-progress";
import { isSavedEdit } from "@/expenses/infrastructure/draft-intent-storage";
import type { WizardInitInput } from "./use-wizard-init";

/** `?resume=1`: the screen before this one just filled the draft, so it opens without asking. */
export function useResumeInit({ modes, me, onOpen }: Pick<WizardInitInput, "modes" | "me" | "onOpen">) {
  const resumedRef = useRef(false);
  useEffect(() => {
    if (!modes.resumesDraft || !me || resumedRef.current) return;
    const draft = useDraftStore.getState();
    // An edit left open since is resumed from its banner, as an edit.
    if (!draft.expense || isSavedEdit(draft.expense)) return;
    resumedRef.current = true;
    onOpen(nextScreen(draft, me.id));
  }, [modes.resumesDraft, me, onOpen]);
}

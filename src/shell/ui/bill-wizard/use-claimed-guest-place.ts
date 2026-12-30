"use client";

import { useEffect } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import { claimerOf } from "@/groups/domain/membership";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseClaimedGuestPlaceInput {
  flow: Pick<WizardFlow, "formOpened" | "dispatch">;
  pendingSave: WizardData["pendingSave"];
  guests: WizardData["store"]["guests"];
  billGroup: GroupSnapshot | null;
}

/** Whoever claims a guest while the bill is being written takes the guest's place in it by account. */
export function useClaimedGuestPlace({ flow, pendingSave, guests, billGroup }: UseClaimedGuestPlaceInput) {
  const { formOpened, dispatch } = flow;

  useEffect(() => {
    if (!formOpened || pendingSave) return;
    for (const { id } of guests) {
      const claimer = claimerOf(billGroup, id);
      if (claimer === undefined) continue;
      useDraftStore.getState().replaceGuest(id, claimer);
      dispatch({ type: "restart-division" });
    }
  }, [formOpened, pendingSave, guests, billGroup, dispatch]);
}

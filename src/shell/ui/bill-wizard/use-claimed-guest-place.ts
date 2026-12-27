"use client";

import { useEffect } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { guestCountedTwice } from "@/expenses/domain/claimed-guest";
import type { GroupSnapshot } from "@/groups/domain/group";
import { claimerOf } from "@/groups/domain/membership";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseClaimedGuestPlaceInput {
  flow: Pick<WizardFlow, "formOpened" | "dispatch">;
  pendingSave: WizardData["pendingSave"];
  store: Pick<WizardData["store"], "expense" | "participants" | "guests">;
  billGroup: GroupSnapshot | null;
}

export function useClaimedGuestPlace({ flow, pendingSave, store, billGroup }: UseClaimedGuestPlaceInput) {
  const { formOpened, dispatch } = flow;
  const { expense, participants, guests } = store;

  useEffect(() => {
    if (!formOpened || pendingSave || !expense || !billGroup) return;
    const claims = new Map(
      billGroup.formerGuests.flatMap(({ id, expenseId, claimedBy }): [string, string][] =>
        expenseId === expense.id && claimedBy !== undefined ? [[id, claimedBy]] : [],
      ),
    );
    const guestId = guestCountedTwice(
      { userIds: participants.map(({ id }) => id), guestIds: guests.map(({ id }) => id) },
      expense.recordedUserIds ?? [],
      claims,
    );
    const claimer = guestId === undefined ? undefined : claimerOf(billGroup, guestId);
    if (guestId === undefined || claimer === undefined) return;
    useDraftStore.getState().replaceGuest(guestId, claimer);
    dispatch({ type: "restart-division" });
  }, [formOpened, pendingSave, expense, participants, guests, billGroup, dispatch]);
}

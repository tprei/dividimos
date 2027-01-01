"use client";

import { useEffect, useState } from "react";
import { bringAwaitedGuests, readAwaitedGuests } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import { selectMoneyRead } from "@/groups/application/money-read";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import type { WizardFlow } from "./use-wizard-flow";

interface UseAwaitedGuestsInput {
  me: Me | null;
  pendingSave: boolean;
  dispatch: WizardFlow["dispatch"];
}

/**
 * Brings in the guests of the bill's group as soon as its bills are read. True while nobody knows who they are yet,
 * and false again once the read failed, so the bill can go on without them.
 */
export function useAwaitedGuests({ me, pendingSave, dispatch }: UseAwaitedGuestsInput): boolean {
  const groupId = useDraftStore((state) =>
    state.awaitsGroupGuests && !pendingSave ? (state.expense?.groupId ?? null) : null,
  );
  const known = useAppStore((state) => groupId !== null && selectMoneyRead(state, groupId) === "ready");
  const [failedGroupId, setFailedGroupId] = useState<string | null>(null);

  useEffect(() => {
    if (groupId === null || me === null) return;
    if (known) {
      if (bringAwaitedGuests(me)) dispatch({ type: "restart-division" });
      return;
    }
    let active = true;
    void readAwaitedGuests(groupId).catch(() => {
      if (active) setFailedGroupId(groupId);
    });
    return () => {
      active = false;
    };
  }, [me, groupId, known, dispatch]);

  return groupId !== null && !known && failedGroupId !== groupId;
}

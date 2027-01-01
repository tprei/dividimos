"use client";

import { useEffect, useState } from "react";
import { bringAwaitedGuests, readAwaitedGuests } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { AwaitedGuests } from "@/expenses/domain/group-people";
import { selectMoneyRead } from "@/groups/application/money-read";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import type { WizardFlow } from "./use-wizard-flow";

interface UseAwaitedGuestsInput {
  me: Me | null;
  pendingSave: boolean;
  dispatch: WizardFlow["dispatch"];
}

/** Brings in the guests of the bill's group as soon as its bills are read. Null once the bill waits for nobody. */
export function useAwaitedGuests({ me, pendingSave, dispatch }: UseAwaitedGuestsInput): AwaitedGuests | null {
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

  if (groupId === null || known) return null;
  return failedGroupId === groupId ? "failed" : "reading";
}

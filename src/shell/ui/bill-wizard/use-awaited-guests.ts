"use client";

import { useEffect, useState } from "react";
import { bringAwaitedGuests, readAwaitedGuests } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";

/**
 * Brings in the guests of the bill's group as soon as its bills are read. True while nobody knows who they are yet,
 * and false again once the read failed, so the bill can go on without them.
 */
export function useAwaitedGuests(pendingSave: boolean): boolean {
  const groupId = useDraftStore((state) => (state.awaitsGroupGuests && !pendingSave ? (state.expense?.groupId ?? null) : null));
  const known = useAppStore((state) => groupId !== null && selectMoneyRead(state, groupId) === "ready");
  const [failedGroupId, setFailedGroupId] = useState<string | null>(null);

  useEffect(() => {
    if (groupId === null) return;
    if (known) {
      bringAwaitedGuests();
      return;
    }
    let active = true;
    void readAwaitedGuests(groupId).catch(() => {
      if (active) setFailedGroupId(groupId);
    });
    return () => {
      active = false;
    };
  }, [groupId, known]);

  return groupId !== null && !known && failedGroupId !== groupId;
}

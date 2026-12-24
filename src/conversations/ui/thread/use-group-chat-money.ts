"use client";

import { useMemo } from "react";
import { type DebtRow, debtRowsForGroup } from "@/groups/domain/debts";
import { type GroupPerson, personIn, shortNamesIn } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";

interface GroupChatMoneyOptions {
  me: Me | null;
  snapshot: GroupSnapshot | null;
}

export interface GroupChatMoney {
  debtRows: DebtRow[];
  netCents: number;
  /** Mid-sentence name, "você" for the viewer. Null for someone the group never listed. */
  nameOf: (id: string) => string | null;
  personOf: (id: string) => GroupPerson | null;
}

export function useGroupChatMoney({ me, snapshot }: GroupChatMoneyOptions): GroupChatMoney {
  const debtRows = useMemo(
    () => (snapshot && me ? debtRowsForGroup(snapshot, me.id) : []),
    [me, snapshot],
  );
  const netCents = debtRows.reduce(
    (sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents),
    0,
  );
  const people = useMemo(() => {
    const names = shortNamesIn(snapshot ?? undefined, me?.id);
    return {
      nameOf: (id: string) => names.get(id) ?? null,
      personOf: (id: string) => personIn(snapshot ?? undefined, id),
    };
  }, [snapshot, me?.id]);
  return { debtRows, netCents, ...people };
}

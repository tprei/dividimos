"use client";

import { useCallback, useMemo } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { debtRowsForGroup } from "@/groups/domain/debts";
import { guestOf } from "@/groups/domain/event-names";
import { acceptedMembers, departedMembersOf } from "@/groups/domain/membership";
import type { Me, Person } from "@/people/domain/person";

interface GroupChatMoneyOptions {
  me: Me | null;
  snapshot: GroupSnapshot | null;
}

export function useGroupChatMoney({ me, snapshot }: GroupChatMoneyOptions) {
  const accepted = useMemo(() => acceptedMembers(snapshot?.members), [snapshot]);
  const debtRows = useMemo(
    () => (snapshot && me ? debtRowsForGroup(snapshot, me.id) : []),
    [me, snapshot],
  );
  const netCents = debtRows.reduce(
    (sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents),
    0,
  );
  const profileById = useMemo(() => {
    const profiles = new Map<string, Person>();
    for (const member of snapshot?.members ?? []) profiles.set(member.userId, member.user);
    for (const person of snapshot ? departedMembersOf(snapshot) : []) {
      if (!profiles.has(person.id)) profiles.set(person.id, person);
    }
    const counterparty = snapshot?.dmCounterparty;
    if (counterparty && !profiles.has(counterparty.id)) profiles.set(counterparty.id, counterparty);
    return profiles;
  }, [snapshot]);
  const nameOf = useCallback(
    (userId: string) =>
      profileById.get(userId)?.name ??
      (snapshot ? guestOf(snapshot, userId)?.displayName : undefined) ??
      "Alguém",
    [profileById, snapshot],
  );
  const profileOf = useCallback((userId: string) => profileById.get(userId), [profileById]);
  const paymentCounterparties = useMemo(() => {
    const owedByMe = new Map<string, number>();
    const owedToMe = new Map<string, number>();
    for (const row of debtRows) {
      if (row.counterpartyKind !== "user" || row.counterpartyDeparted) continue;
      (row.direction === "owes" ? owedByMe : owedToMe).set(row.counterpartyId, row.amountCents);
    }
    return accepted
      .filter((member) => member.userId !== me?.id)
      .map((member) => ({
        id: member.userId,
        name: member.user.name,
        avatarUrl: member.user.avatarUrl,
        handle: member.user.handle,
        owedByMeCents: owedByMe.get(member.userId) ?? 0,
        owedToMeCents: owedToMe.get(member.userId) ?? 0,
      }));
  }, [accepted, debtRows, me?.id]);
  return { debtRows, netCents, nameOf, profileOf, paymentCounterparties };
}

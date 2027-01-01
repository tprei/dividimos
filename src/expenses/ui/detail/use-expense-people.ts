"use client";

import { useCallback, useMemo } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { departedMembersOf, memberOf } from "@/groups/domain/membership";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";

interface PersonOnBill {
  id: string;
  name: string;
  avatarUrl: string | null;
  isGuest: boolean;
}

export interface ExpensePeople {
  invitedUserIds: Set<string>;
  /** The name of an account, or of a guest who is or was on the bill. */
  nameOf: (personId: string) => string;
  avatarUrlOf: (userId: string) => string | null;
  personAt: (participantIndex: number) => PersonOnBill;
}

export function useExpensePeople({
  expenseId,
  detail,
  snapshot,
}: {
  expenseId: string;
  detail: ExpenseDetail | undefined;
  snapshot: GroupSnapshot | undefined;
}): ExpensePeople {
  const members = snapshot?.members;
  const invitedUserIds = useMemo(() => {
    const ids = new Set<string>();
    for (const member of members ?? []) {
      if (member.status === "invited") ids.add(member.userId);
    }
    return ids;
  }, [members]);

  const payloadParticipants = detail?.current.payload.participants;

  const personOf = useCallback(
    (userId: string) =>
      memberOf(snapshot?.members, userId)?.user ??
      (snapshot && departedMembersOf(snapshot).find((person) => person.id === userId)) ??
      detail?.participants.find(({ user }) => user?.id === userId)?.user,
    [snapshot, detail],
  );

  /** Every guest the bill ever had, by the last name they had there. */
  const guestNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const { payload } of detail?.versions ?? []) {
      for (const participant of payload.participants) {
        if (participant.kind !== "guest" || participant.guestId === null) continue;
        if (!names.has(participant.guestId)) names.set(participant.guestId, participant.displayName);
      }
    }
    return names;
  }, [detail]);

  const nameOf = useCallback(
    (personId: string): string => personOf(personId)?.name ?? guestNames.get(personId) ?? "Alguém",
    [personOf, guestNames],
  );

  const avatarUrlOf = useCallback((userId: string): string | null => personOf(userId)?.avatarUrl ?? null, [personOf]);

  const personAt = useCallback(
    (participantIndex: number): PersonOnBill => {
      const participant = detail?.participants.find((person) => person.participantIndex === participantIndex);
      const id = participant?.user?.id ?? participant?.guest?.id ?? `${expenseId}:${participantIndex}`;
      const ref = payloadParticipants?.[participantIndex];
      if (ref?.kind === "user") {
        return { id, name: nameOf(ref.userId), avatarUrl: avatarUrlOf(ref.userId), isGuest: false };
      }
      return { id, name: ref?.displayName ?? "Alguém", avatarUrl: null, isGuest: ref !== undefined };
    },
    [detail, payloadParticipants, expenseId, nameOf, avatarUrlOf],
  );

  return { invitedUserIds, nameOf, avatarUrlOf, personAt };
}

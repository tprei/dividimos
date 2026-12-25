"use client";

import { useCallback, useMemo } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { departedMembersOf, memberOf } from "@/groups/domain/membership";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";

export interface ExpensePeople {
  invitedUserIds: Set<string>;
  nameOf: (userId: string) => string;
  avatarUrlOf: (userId: string) => string | null;
  participantName: (participantIndex: number) => string;
  participantId: (index: number) => string;
  participantAvatarUrl: (participantIndex: number) => string | null;
  participantIsGuest: (participantIndex: number) => boolean;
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

  const nameOf = useCallback((userId: string): string => personOf(userId)?.name ?? "Alguém", [personOf]);

  const avatarUrlOf = useCallback(
    (userId: string): string | null => personOf(userId)?.avatarUrl ?? null,
    [personOf],
  );

  const userIdAt = useCallback(
    (participantIndex: number): string | undefined => {
      const ref = payloadParticipants?.[participantIndex];
      if (ref?.kind === "user") return ref.userId;
      return detail?.participants.find((person) => person.participantIndex === participantIndex)?.user?.id;
    },
    [payloadParticipants, detail],
  );

  const participantName = useCallback(
    (participantIndex: number): string => {
      const userId = userIdAt(participantIndex);
      if (userId !== undefined) return nameOf(userId);
      const ref = payloadParticipants?.[participantIndex];
      return ref?.kind === "guest" ? ref.displayName : "Alguém";
    },
    [payloadParticipants, userIdAt, nameOf],
  );

  const participantId = useCallback((index: number): string => {
    const participant = detail?.participants.find((person) => person.participantIndex === index);
    return participant?.user?.id ?? participant?.guest?.id ?? `${expenseId}:${index}`;
  }, [detail, expenseId]);

  const participantAvatarUrl = useCallback(
    (participantIndex: number): string | null => {
      const userId = userIdAt(participantIndex);
      return userId === undefined ? null : avatarUrlOf(userId);
    },
    [userIdAt, avatarUrlOf],
  );

  const participantIsGuest = useCallback(
    (participantIndex: number): boolean =>
      payloadParticipants?.[participantIndex]?.kind === "guest" && userIdAt(participantIndex) === undefined,
    [payloadParticipants, userIdAt],
  );

  return {
    invitedUserIds,
    nameOf,
    avatarUrlOf,
    participantName,
    participantId,
    participantAvatarUrl,
    participantIsGuest,
  };
}

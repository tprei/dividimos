"use client";

import { useCallback, useMemo } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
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

  const nameOf = useCallback(
    (userId: string): string => {
      const member = memberOf(members, userId);
      if (member) return member.user.name;
      const formerMember = snapshot?.formerMembers.find((person) => person.id === userId);
      if (formerMember) return formerMember.name;
      const participantUser = detail?.participants
        .map((p) => p.user)
        .find((user) => user?.id === userId);
      if (participantUser) return participantUser.name;
      return "Alguém";
    },
    [members, snapshot, detail],
  );

  const avatarUrlOf = useCallback(
    (userId: string): string | null => {
      const member = memberOf(members, userId);
      if (member) return member.user.avatarUrl;
      const participantUser = detail?.participants
        .map((p) => p.user)
        .find((user) => user?.id === userId);
      if (participantUser) return participantUser.avatarUrl;
      return null;
    },
    [members, detail],
  );

  const participantName = useCallback(
    (participantIndex: number): string => {
      const ref = payloadParticipants?.[participantIndex];
      if (!ref) return "Alguém";
      if (ref.kind === "user") return nameOf(ref.userId);
      return ref.displayName;
    },
    [payloadParticipants, nameOf],
  );

  const participantId = useCallback((index: number): string => {
    const participant = detail?.participants.find((person) => person.participantIndex === index);
    return participant?.user?.id ?? participant?.guest?.id ?? `${expenseId}:${index}`;
  }, [detail, expenseId]);

  const participantAvatarUrl = useCallback(
    (participantIndex: number): string | null => {
      const ref = payloadParticipants?.[participantIndex];
      if (!ref || ref.kind !== "user") return null;
      return avatarUrlOf(ref.userId);
    },
    [payloadParticipants, avatarUrlOf],
  );

  const participantIsGuest = useCallback(
    (participantIndex: number): boolean =>
      payloadParticipants?.[participantIndex]?.kind === "guest",
    [payloadParticipants],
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

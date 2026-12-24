"use client";

import { useMemo } from "react";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { useAppStore } from "@/store/app-store";
import type { Me, Person } from "@/people/domain/person";

interface KnownContactsOptions {
  me: Me | null;
}

export function useKnownContacts({ me }: KnownContactsOptions) {
  const groupOrder = useAppStore((s) => s.groupOrder);
  const groups = useAppStore((s) => s.groups);
  const { knownContacts, existingDmIds } = useMemo(() => {
    const contacts = new Map<string, Person>();
    const dmIds = new Set<string>();
    if (me) {
      for (const groupId of groupOrder) {
        const snapshot = groups[groupId];
        if (!snapshot) continue;
        if (snapshot.group.kind === "dm") {
          const other = snapshot.members.find((m) => m.userId !== me.id);
          const counterpartId = other?.userId ?? snapshot.dmCounterparty?.id;
          if (counterpartId) dmIds.add(counterpartId);
          continue;
        }
        for (const member of otherAcceptedMembers(snapshot.members, me.id)) {
          if (!contacts.has(member.userId)) {
            contacts.set(member.userId, member.user);
          }
        }
      }
    }
    return { knownContacts: [...contacts.values()], existingDmIds: dmIds };
  }, [me, groupOrder, groups]);
  return { knownContacts, existingDmIds };
}

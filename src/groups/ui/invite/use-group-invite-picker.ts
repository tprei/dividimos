"use client";

import { useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { inviteMember } from "@/groups/application/invite-member";
import { rankInvitablePeople } from "@/groups/application/known-people";
import type { GroupMember } from "@/groups/domain/group";
import { matchPeople, parseHandleQuery } from "@/people/domain/person-search";
import type { Person } from "@/people/domain/person";
import { useMe } from "@/people/ui/use-me";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { useHandleLookup } from "./use-handle-lookup";

const RECENT_PEOPLE = 6;

interface GroupInvitePickerProps {
  groupId: string;
  members: GroupMember[];
  onInvited: () => void;
}

function unavailableReason(
  members: readonly GroupMember[],
  blockedUsers: readonly Person[],
  userId: string,
): "member" | "invited" | "blocked" | null {
  const member = members.find((candidate) => candidate.userId === userId);
  if (member) return member.status === "accepted" ? "member" : "invited";
  return blockedUsers.some((person) => person.id === userId) ? "blocked" : null;
}

export function useGroupInvitePicker({ groupId, members, onInvited }: GroupInvitePickerProps) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const invitingRef = useRef(false);
  const meId = useMe()?.id ?? "";
  const groups = useAppStore((s) => s.groups);
  const groupOrder = useAppStore((s) => s.groupOrder);
  const blockedUsers = useAppStore((s) => s.blockedUsers);
  const eligible = useMemo(
    () => rankInvitablePeople({ groups, groupOrder, meId, blockedUsers, members }),
    [groups, groupOrder, meId, blockedUsers, members],
  );

  const trimmed = query.trim();
  const parsed = parseHandleQuery(query);
  const { lookup, retry } = useHandleLookup(parsed.kind === "explicit" ? parsed.handle : null);
  const implicitHandle = parsed.kind === "implicit" ? parsed.handle : null;
  const found = lookup.status === "found" ? lookup.profile : null;
  const unavailable = found === null ? null : unavailableReason(members, blockedUsers, found.id);

  let people: Person[];
  if (trimmed !== "") {
    const matches = matchPeople(eligible, query);
    people =
      parsed.kind === "explicit"
        ? matches.filter((person) => person.handle !== parsed.handle && (found === null || person.id !== found.id))
        : matches;
  } else if (showAll) {
    people = eligible;
  } else {
    people = eligible.slice(0, RECENT_PEOPLE);
  }

  const invite = async (person: Person) => {
    if (invitingRef.current) return;
    invitingRef.current = true;
    setInvitingId(person.id);
    try {
      await inviteMember(groupId, person.id);
      toast.success(`Convite enviado para @${person.handle}`);
      onInvited();
    } catch (error) {
      toast.error(requestErrorMessage(error));
    } finally {
      invitingRef.current = false;
      setInvitingId(null);
    }
  };

  return {
    query,
    setQuery,
    people,
    hasMore: trimmed === "" && !showAll && eligible.length > RECENT_PEOPLE,
    showMore: () => setShowAll(true),
    lookup,
    retry,
    implicitHandle,
    unavailable,
    invitingId,
    invite,
  };
}

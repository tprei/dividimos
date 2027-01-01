"use client";

import { useMemo } from "react";
import { useOpenRoomFromDraft } from "@/rooms/ui/open/use-open-room-from-draft";
import { voicePeople } from "@/expenses/application/voice-people";
import { defaultGroupName as defaultGroupNameOf } from "@/people/domain/display-name";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { selectMoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isAcceptedMember } from "@/groups/domain/membership";
import { useAppStore } from "@/store/app-store";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseWizardGroupContextInput {
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  groups: WizardData["groups"];
  groupOrder: WizardData["groupOrder"];
  groupsPending: WizardData["groupsPending"];
  blockedUsers: WizardData["blockedUsers"];
  flow: Pick<WizardFlow, "ownsDraft" | "roomGroupAsked">;
}

export function useWizardGroupContext({
  modes,
  me,
  store,
  groups,
  groupOrder,
  groupsPending,
  blockedUsers,
  flow,
}: UseWizardGroupContextInput) {
  const { ownsDraft, roomGroupAsked } = flow;

  const groupSnapshots = useMemo(
    () => groupOrder.map((id) => groups[id]).filter((g): g is GroupSnapshot => !!g && g.group.kind === "group"),
    [groupOrder, groups],
  );
  const billGroupId = store.expense?.groupId;
  const knowsGuests = useAppStore(
    (state) => billGroupId !== undefined && selectMoneyRead(state, billGroupId) === "ready",
  );
  const billGroup = useMemo(() => {
    const snapshot = billGroupId ? (groups[billGroupId] ?? null) : null;
    // Who was a guest in an older read may have an account by now, so nobody is offered from it.
    return snapshot === null || knowsGuests ? snapshot : { ...snapshot, guests: [], lastBillPeople: [] };
  }, [billGroupId, groups, knowsGuests]);
  const entryGroup = modes.entryGroupId ? (groups[modes.entryGroupId] ?? null) : null;
  // A receipt or a recording starts a bill, so a draft from another visit says nothing about its group.
  const startGroup = (ownsDraft ? billGroup : null) ?? entryGroup;
  const roomGroups = useMemo(
    () => groupSnapshots.filter(({ members }) => isAcceptedMember(members, me?.id ?? "")),
    [groupSnapshots, me],
  );
  const choosesRoomGroup = startGroup === null && (groupsPending || roomGroups.length > 0);
  const voicePeopleList = useMemo(
    () => voicePeople(startGroup, groups, groupOrder, me?.id ?? null, blockedUsers),
    [startGroup, groups, groupOrder, me, blockedUsers],
  );
  const assignmentRoomEntry = useOpenRoomFromDraft({
    host: me ? { id: me.id, name: me.name } : null,
    groupId: startGroup?.group.id ?? null,
  });

  const defaultGroupName = useMemo(
    () => defaultGroupNameOf([...store.participants, ...store.guests].map((person) => person.name)),
    [store.participants, store.guests],
  );

  return {
    groupSnapshots,
    billGroup,
    startGroup,
    roomGroups,
    choosesRoomGroup,
    asksRoomGroupFirst: modes.startsRoom && !roomGroupAsked && choosesRoomGroup,
    voicePeopleList,
    assignmentRoomEntry,
    defaultGroupName,
  };
}

export type WizardGroupContext = ReturnType<typeof useWizardGroupContext>;

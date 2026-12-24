"use client";

import { useCallback, useMemo, useState } from "react";
import { useOpenRoomFromDraft } from "@/rooms/ui/open/use-open-room-from-draft";
import { voicePeople } from "@/expenses/application/voice-people";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { defaultGroupName as defaultGroupNameOf } from "@/people/domain/display-name";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { billPeople } from "@/expenses/domain/bill-people";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardSelection } from "./use-wizard-selection";

interface UseWizardGroupContextInput {
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  groups: WizardData["groups"];
  groupOrder: WizardData["groupOrder"];
  blockedUsers: WizardData["blockedUsers"];
  flow: Pick<WizardFlow, "ownsDraft" | "dispatch">;
  scan: WizardSelection["scan"];
}

export function useWizardGroupContext({
  modes,
  me,
  store,
  groups,
  groupOrder,
  blockedUsers,
  flow,
  scan,
}: UseWizardGroupContextInput) {
  const { ownsDraft, dispatch } = flow;
  const { scanDraftContext, setScanDraftContext } = scan;

  const groupSnapshots = useMemo(
    () =>
      groupOrder
        .map((id) => groups[id])
        .filter((g): g is GroupSnapshot => !!g && g.group.kind === "group"),
    [groupOrder, groups],
  );
  const billGroupId = store.expense?.groupId;
  const billGroup = billGroupId ? (groups[billGroupId] ?? null) : null;
  const entryGroup = modes.entryGroupId ? (groups[modes.entryGroupId] ?? null) : null;
  // A receipt or a recording starts a bill, so a draft from another visit says nothing about its group.
  const startGroup = (ownsDraft ? billGroup : null) ?? entryGroup;
  const voicePeopleList = useMemo(
    () => voicePeople(startGroup, groups, groupOrder, me?.id ?? null, blockedUsers),
    [startGroup, groups, groupOrder, me, blockedUsers],
  );
  const scanRoomGroupId = scanDraftContext?.groupId ?? startGroup?.group.id ?? null;
  const scanRoomInConversation =
    scanRoomGroupId !== null && groups[scanRoomGroupId]?.group.kind === "dm";
  const assignmentRoomEntry = useOpenRoomFromDraft({
    host: me ? { id: me.id, name: me.name } : null,
    groupId: scanRoomGroupId,
  });
  const scanParticipants = useMemo(() => {
    if (!me) return [];
    const { participants, guests } = scanDraftContext ?? { participants: [], guests: [] };
    return billPeople([me, ...participants.filter((person) => person.id !== me.id)], guests);
  }, [me, scanDraftContext]);

  const [scanParticipantsOpen, setScanParticipantsOpen] = useState(false);

  const handleReviewingChange = useCallback(
    (reviewing: boolean) => {
      dispatch({ type: "review-scan", reviewing });
      if (!reviewing) {
        setScanDraftContext(null);
        return;
      }
      if (!me) return;
      setScanDraftContext({
        groupId: startGroup?.group.id ?? null,
        participants: [me, ...otherAcceptedMembers(startGroup?.members, me.id).map((member) => member.user)],
        guests: [],
      });
    },
    [me, startGroup, setScanDraftContext, dispatch],
  );

  const defaultGroupName = useMemo(
    () => defaultGroupNameOf([...store.participants, ...store.guests].map((person) => person.name)),
    [store.participants, store.guests],
  );

  return {
    groupSnapshots,
    billGroup,
    startGroup,
    voicePeopleList,
    scanRoomGroupId,
    scanRoomInConversation,
    assignmentRoomEntry,
    scanParticipants,
    scanParticipantsOpen,
    setScanParticipantsOpen,
    handleReviewingChange,
    defaultGroupName,
  };
}

export type WizardGroupContext = ReturnType<typeof useWizardGroupContext>;

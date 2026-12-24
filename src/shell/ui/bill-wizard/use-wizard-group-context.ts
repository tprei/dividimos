"use client";

import { useCallback, useMemo, useState } from "react";
import { useOpenRoomFromDraft } from "@/rooms/ui/open/use-open-room-from-draft";
import { voicePeople } from "@/expenses/application/voice-people";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { defaultGroupName as defaultGroupNameOf } from "@/people/domain/display-name";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import type { ItemDivisionParticipant } from "@/expenses/ui/division/item-division-editor";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow-state";
import type { WizardSelection } from "./use-wizard-selection";

interface UseWizardGroupContextInput {
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  groups: WizardData["groups"];
  groupOrder: WizardData["groupOrder"];
  blockedUsers: WizardData["blockedUsers"];
  flow: Pick<WizardFlow, "step" | "billType" | "reviewingScan" | "setReviewingScan">;
  selection: Pick<WizardSelection, "selectedGroupId" | "scanDraftContext" | "setScanDraftContext">;
}

export function useWizardGroupContext({
  modes,
  me,
  store,
  groups,
  groupOrder,
  blockedUsers,
  flow,
  selection,
}: UseWizardGroupContextInput) {
  const { step, billType, reviewingScan, setReviewingScan } = flow;
  const { selectedGroupId, scanDraftContext, setScanDraftContext } = selection;

  const isTypeStep = step === "type";
  const isSingleFlow =
    !isTypeStep &&
    (store.expense?.expenseType === "single_amount" || billType === "single_amount");
  const groupSnapshots = useMemo(
    () =>
      groupOrder
        .map((id) => groups[id])
        .filter((g): g is GroupSnapshot => !!g && g.group.kind === "group"),
    [groupOrder, groups],
  );
  const selectedGroup = selectedGroupId ? groups[selectedGroupId] ?? null : null;
  const voicePeopleList = useMemo(
    () => voicePeople(selectedGroup, groups, groupOrder, me?.id ?? null, blockedUsers),
    [selectedGroup, groups, groupOrder, me, blockedUsers],
  );
  const scanGroup = selectedGroup ?? (
    modes.entryGroupId ? groups[modes.entryGroupId] ?? null : null
  );
  const scanRoomGroupId = scanDraftContext?.groupId ?? scanGroup?.group.id ?? null;
  const scanRoomInConversation =
    scanRoomGroupId !== null && groups[scanRoomGroupId]?.group.kind === "dm";
  const assignmentRoomEntry = useOpenRoomFromDraft({
    host: me ? { id: me.id, name: me.name } : null,
    groupId: scanRoomGroupId,
  });
  const activeParticipants = reviewingScan && scanDraftContext ? scanDraftContext.participants : store.participants;
  const activeGuests = reviewingScan && scanDraftContext ? scanDraftContext.guests : store.guests;
  const scanParticipants = useMemo<ItemDivisionParticipant[]>(() => {
    if (!me) return [];
    const others = activeParticipants.filter((participant) => participant.id !== me.id);
    return [
      { id: me.id, name: me.name, handle: me.handle, avatarUrl: me.avatarUrl ?? null, isGuest: false },
      ...others.map((participant) => ({
        id: participant.id,
        name: participant.name,
        handle: participant.handle,
        avatarUrl: participant.avatarUrl ?? null,
        isGuest: false,
      })),
      ...activeGuests.map((guest) => ({
        id: guest.id,
        name: guest.name,
        handle: null,
        avatarUrl: null,
        isGuest: true,
      })),
    ];
  }, [me, activeParticipants, activeGuests]);

  const [scanParticipantsOpen, setScanParticipantsOpen] = useState(false);

  const handleReviewingChange = useCallback(
    (reviewing: boolean) => {
      setReviewingScan(reviewing);
      if (!reviewing) {
        setScanDraftContext(null);
        return;
      }
      if (!me) return;
      const initialParticipants: Person[] = [me];
      for (const member of otherAcceptedMembers(scanGroup?.members, me.id)) {
        initialParticipants.push(member.user);
      }
      setScanDraftContext({
        groupId: scanGroup?.group.id ?? null,
        participants: initialParticipants,
        guests: [],
      });
    },
    [me, scanGroup, setScanDraftContext, setReviewingScan],
  );

  const defaultGroupName = useMemo(
    () => defaultGroupNameOf([...store.participants, ...store.guests].map((person) => person.name)),
    [store.participants, store.guests],
  );

  return {
    isTypeStep,
    isSingleFlow,
    groupSnapshots,
    selectedGroup,
    voicePeopleList,
    scanGroup,
    scanRoomGroupId,
    scanRoomInConversation,
    assignmentRoomEntry,
    activeParticipants,
    activeGuests,
    scanParticipants,
    scanParticipantsOpen,
    setScanParticipantsOpen,
    handleReviewingChange,
    defaultGroupName,
  };
}

export type WizardGroupContext = ReturnType<typeof useWizardGroupContext>;

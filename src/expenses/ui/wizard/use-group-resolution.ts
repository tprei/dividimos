"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { dmErrorMessage, startDirectMessage } from "@/groups/application/start-direct-message";
import { decideExpenseGroup } from "@/expenses/domain/draft-group";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { otherAcceptedMembers } from "@/groups/domain/membership";

/**
 * Where this bill should live, decided but not yet written.
 *
 * A new group is described rather than created so the submit can write the
 * group and the bill in one transaction.
 */
export type GroupPlan =
  | { kind: "existing"; groupId: string }
  | { kind: "create"; name: string; memberIds: string[] }
  | { kind: "none" }
  | { kind: "invalid" };

export function useGroupResolution({
  me,
  groups,
  initialGroupId,
  isDmMode,
}: {
  me: Me;
  groups: GroupSnapshot[];
  initialGroupId: string | null;
  isDmMode: boolean;
}) {
  const groupPick = useDraftStore((s) => s.groupPick);
  const createGroupEnabled = useDraftStore((s) => s.createGroupEnabled);
  const createGroupName = useDraftStore((s) => s.createGroupName);
  const setCreateGroupEnabled = useDraftStore((s) => s.setCreateGroupEnabled);
  const setCreateGroupName = useDraftStore((s) => s.setCreateGroupName);
  const groupSelection = isDmMode ? "dm" : (groupPick ?? initialGroupId);

  const handleGroupSelect = useCallback(
    (value: string | null) => {
      const draftStore = useDraftStore.getState();
      draftStore.setGroupSelection(value);
      if (value !== "dm") draftStore.setCreateGroupEnabled(value === "create" || value === null);
      if (value === "create" || value === "dm") return;
      for (const participant of draftStore.participants) {
        if (participant.id !== me.id) draftStore.removeParticipant(participant.id);
      }
      if (!value) return;
      const group = groups.find((snapshot) => snapshot.group.id === value);
      if (!group) return;
      for (const member of otherAcceptedMembers(group.members, me.id)) {
        draftStore.addParticipant(member.user);
      }
    },
    [groups, me.id],
  );

  const planGroup = useCallback(
    async (defaultGroupName: string): Promise<GroupPlan> => {
      const state = useDraftStore.getState();
      const decision = decideExpenseGroup({
        selection: groupSelection,
        dmForced: isDmMode,
        otherUserIds: state.participants
          .filter((participant) => participant.id !== me.id)
          .map((participant) => participant.id),
        hasGuests: state.guests.length > 0,
        createGroupEnabled,
        createGroupName,
        defaultGroupName,
      });
      if (decision.kind === "dm") {
        if (isDmMode && initialGroupId) return { kind: "existing", groupId: initialGroupId };
        try {
          const dm = await startDirectMessage(decision.otherUserId);
          const draftStore = useDraftStore.getState();
          draftStore.setGroupSelection(dm.groupId);
          draftStore.setCreateGroupEnabled(false);
          return { kind: "existing", groupId: dm.groupId };
        } catch (error) {
          toast.error(dmErrorMessage(error));
          return { kind: "invalid" };
        }
      }
      if (decision.kind === "invalid") {
        toast.error(decision.message);
        return { kind: "invalid" };
      }
      // Nothing is created here. The group is born with the bill in one
      // transaction, so abandoning or failing the submit leaves nothing.
      return decision;
    },
    [createGroupEnabled, createGroupName, groupSelection, initialGroupId, isDmMode, me.id],
  );

  return {
    groupSelection,
    createGroupName,
    createGroupEnabled,
    setCreateGroupName,
    setCreateGroupEnabled,
    handleGroupSelect,
    planGroup,
  };
}

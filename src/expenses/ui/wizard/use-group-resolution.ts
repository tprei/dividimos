"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { dmErrorMessage, getOrCreateDm } from "@/groups/application/start-direct-message";
import { decideBillGroup } from "@/expenses/domain/draft-group";
import { useBillStore } from "@/expenses/application/draft-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import type { UserProfile } from "@/people/domain/person";
import type { User } from "@/people/domain/person";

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

export function profileToUser(profile: UserProfile): User {
  return {
    id: profile.id,
    email: "",
    handle: profile.handle,
    name: profile.name,
    avatarUrl: profile.avatarUrl ?? undefined,
    onboarded: true,
    createdAt: "",
  };
}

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
  const groupPick = useBillStore((s) => s.groupPick);
  const createGroupEnabled = useBillStore((s) => s.createGroupEnabled);
  const createGroupName = useBillStore((s) => s.createGroupName);
  const setCreateGroupEnabled = useBillStore((s) => s.setCreateGroupEnabled);
  const setCreateGroupName = useBillStore((s) => s.setCreateGroupName);
  const groupSelection = isDmMode ? "dm" : (groupPick ?? initialGroupId);

  const handleGroupSelect = useCallback(
    (value: string | null) => {
      const billStore = useBillStore.getState();
      billStore.setGroupSelection(value);
      if (value !== "dm") billStore.setCreateGroupEnabled(value === "create" || value === null);
      if (value === "create" || value === "dm") return;
      for (const participant of billStore.participants) {
        if (participant.id !== me.id) billStore.removeParticipant(participant.id);
      }
      if (!value) return;
      const group = groups.find((snapshot) => snapshot.group.id === value);
      if (!group) return;
      for (const member of group.members) {
        if (member.userId === me.id || member.status !== "accepted") continue;
        billStore.addParticipant(profileToUser(member.user));
      }
    },
    [groups, me.id],
  );

  const planGroup = useCallback(
    async (defaultGroupName: string): Promise<GroupPlan> => {
      const state = useBillStore.getState();
      const decision = decideBillGroup({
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
          const dm = await getOrCreateDm(decision.otherUserId);
          const billStore = useBillStore.getState();
          billStore.setGroupSelection(dm.groupId);
          billStore.setCreateGroupEnabled(false);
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

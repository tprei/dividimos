"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { GroupSnapshot } from "@/groups/domain/group";
import { UNOPENED_GROUP_NAME } from "@/groups/domain/group-snapshot";
import { firstNameOf } from "@/people/domain/display-name";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import { roomTitleOf } from "@/rooms/domain/room-lines";
import type { RoomCompanyProps } from "@/rooms/ui/open/room-company";
import { clipGroupName } from "@/shared/kernel/group-name";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";
import type { WizardGroupContext } from "./use-wizard-group-context";

interface RoomReceipt {
  result: ScannedReceipt;
  occurredOn: string;
  splitModes: readonly ClaimMode[];
}

interface UseRoomCompanyInput {
  meId: string;
  groupsPending: WizardData["groupsPending"];
  group: Pick<
    WizardGroupContext,
    "startGroup" | "roomGroups" | "choosesRoomGroup" | "asksRoomGroupFirst" | "assignmentRoomEntry"
  >;
  flow: Pick<WizardFlow, "roomTarget" | "dispatch">;
  onLeave: () => void;
}

function shareLabelFor(chosen: GroupSnapshot | null | undefined): string | undefined {
  if (!chosen) return undefined;
  if (chosen.dmCounterparty) return `Criar sala com ${firstNameOf(chosen.dmCounterparty.name)}`;
  const { name } = chosen.group;
  return name === UNOPENED_GROUP_NAME ? undefined : `Criar sala em ${name}`;
}

export function useRoomCompany({ meId, groupsPending, group, flow, onLeave }: UseRoomCompanyInput) {
  const { startGroup, roomGroups, choosesRoomGroup, asksRoomGroupFirst, assignmentRoomEntry: room } = group;
  const { roomTarget, dispatch } = flow;
  const [receipt, setReceipt] = useState<RoomReceipt | null>(null);
  const [answered, setAnswered] = useState<RoomCompanyProps["pending"]>(null);
  const opener = useRef<Element | null>(null);
  const namesPending = groupsPending && roomGroups.some(({ group: { name } }) => name === UNOPENED_GROUP_NAME);
  const picked = roomTarget?.kind === "existing"
    ? roomGroups.find(({ group: { id } }) => id === roomTarget.groupId)
    : null;
  const shareLabel = shareLabelFor(roomTarget === null ? startGroup : picked);

  function shareReceipt(result: ScannedReceipt, occurredOn: string, splitModes: readonly ClaimMode[]) {
    if (roomTarget !== null) {
      const unnamed = roomTarget.kind === "new" && roomTarget.name === "";
      const target = unnamed ? { ...roomTarget, name: clipGroupName(roomTitleOf(result)) } : roomTarget;
      void room.shareReceipt(result, occurredOn, splitModes, target);
      return;
    }
    if (!choosesRoomGroup) {
      void room.shareReceipt(result, occurredOn, splitModes);
      return;
    }
    opener.current = document.activeElement;
    room.clearError();
    setReceipt({ result, occurredOn, splitModes });
  }

  function close() {
    room.clearError();
    flushSync(() => setReceipt(null));
    if (opener.current instanceof HTMLElement) opener.current.focus();
  }

  function create(target: AssignmentGroupTarget) {
    if (receipt === null) return;
    setAnswered(target.kind === "existing" ? { kind: "group", groupId: target.groupId } : { kind: "new" });
    void room.shareReceipt(receipt.result, receipt.occurredOn, receipt.splitModes, target);
  }

  const listed = { meId, groups: namesPending ? [] : roomGroups, groupsPending };
  if (asksRoomGroupFirst) {
    const pick = (target: AssignmentGroupTarget) => dispatch({ type: "pick-room-group", target });
    const company: RoomCompanyProps = {
      ...listed,
      bill: null,
      suggestedName: "",
      pending: null,
      error: null,
      onPickGroup: (groupId) => pick({ kind: "existing", groupId }),
      onCreateGroup: (name) => pick({ kind: "new", name }),
      onBack: onLeave,
    };
    return { company, shareLabel, shareReceipt };
  }

  const title = receipt === null ? "" : roomTitleOf(receipt.result);
  const company: RoomCompanyProps | null = receipt && {
    ...listed,
    bill: { title, occurredOn: receipt.occurredOn, totalCents: receipt.result.totalCents },
    suggestedName: clipGroupName(title),
    pending: room.pending ? answered : null,
    error: room.error,
    onPickGroup: (groupId) => create({ kind: "existing", groupId }),
    onCreateGroup: (name) => create({ kind: "new", name }),
    onBack: close,
  };

  return { company, shareLabel, shareReceipt };
}

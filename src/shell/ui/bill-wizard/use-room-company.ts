"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { UNOPENED_GROUP_NAME } from "@/groups/domain/group-snapshot";
import { isAcceptedMember } from "@/groups/domain/membership";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import { roomTitleOf } from "@/rooms/domain/room-lines";
import type { RoomCompanyProps } from "@/rooms/ui/open/room-company";
import { clipGroupName } from "@/shared/kernel/group-name";
import type { WizardData } from "./use-wizard-data";
import type { WizardGroupContext } from "./use-wizard-group-context";

interface RoomReceipt {
  result: ScannedReceipt;
  occurredOn: string;
  splitModes: readonly ClaimMode[];
}

interface UseRoomCompanyInput {
  meId: string;
  groupsPending: WizardData["groupsPending"];
  group: Pick<WizardGroupContext, "startGroup" | "groupSnapshots" | "assignmentRoomEntry">;
}

export function useRoomCompany({ meId, groupsPending, group }: UseRoomCompanyInput) {
  const { startGroup, groupSnapshots, assignmentRoomEntry: room } = group;
  const [receipt, setReceipt] = useState<RoomReceipt | null>(null);
  const [answered, setAnswered] = useState<RoomCompanyProps["pending"]>(null);
  const opener = useRef<Element | null>(null);
  const groups = groupSnapshots.filter(({ members }) => isAcceptedMember(members, meId));
  const asks = startGroup === null && (groupsPending || groups.length > 0);
  const namesPending = groupsPending && groups.some(({ group: { name } }) => name === UNOPENED_GROUP_NAME);

  function shareReceipt(result: ScannedReceipt, occurredOn: string, splitModes: readonly ClaimMode[]) {
    if (!asks) {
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

  const title = receipt === null ? "" : roomTitleOf(receipt.result);
  const company: RoomCompanyProps | null = receipt && {
    bill: { title, occurredOn: receipt.occurredOn, totalCents: receipt.result.totalCents },
    meId,
    groups: namesPending ? [] : groups,
    groupsPending,
    suggestedName: clipGroupName(title),
    pending: room.pending ? answered : null,
    error: room.error,
    onPickGroup: (groupId) => create({ kind: "existing", groupId }),
    onCreateGroup: (name) => create({ kind: "new", name }),
    onBack: close,
  };

  return { company, shareReceipt };
}

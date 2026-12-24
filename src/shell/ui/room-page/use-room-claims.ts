"use client";

import { useState } from "react";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import {
  setRoomClaim,
  setRoomItemClaims,
  setRoomItemSplitMode,
  setRoomShareMember,
} from "@/rooms/application/claim-item";
import type { AssignmentItemShare, RoomItem, RoomSnapshot } from "@/rooms/domain/room";
import { switchedToPerUnitNotice, switchedToSharedNotice } from "@/rooms/domain/room-notices";
import { canEditItemsOf, canEditRoom } from "@/rooms/domain/room-policy";
import { compareItemAmounts } from "@/rooms/domain/room-preview";
import { namesFor, participantNames, roomItem, savedShares } from "@/rooms/domain/room-snapshot";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import type { RoomEntry } from "./use-room-entry";
import type { RoomNotices } from "./use-room-notices";

/** Who consumed what, one item at a time. */
export function useRoomClaims(roomId: string, { connected, view }: RoomEntry, notices: RoomNotices) {
  const [claimError, setClaimError] = useState<{
    itemId: string;
    participantId: string;
    message: string;
  } | null>(null);
  const [splitError, setSplitError] = useState<{ itemId: string; message: string } | null>(null);
  const hostCanEdit = view?.role === "host" && connected && canEditRoom(view);

  async function claim(
    itemId: string,
    participantId: string,
    ticks: number,
    expectedItemRevision?: number,
  ): Promise<boolean> {
    if (!view || !connected || !canEditItemsOf(view, participantId)) return false;
    const target = view.room.participants.find((participant) => participant.id === participantId);
    const item = view.room.items.find((candidate) => candidate.id === itemId);
    if (!target || target.removed || !item) return false;
    setClaimError(null);
    try {
      await setRoomClaim({
        roomId,
        itemId,
        participantId,
        expectedItemRevision: expectedItemRevision ?? item.revision,
        ticks,
      });
      return true;
    } catch (error) {
      if (error instanceof RequestError && error.code === "stale_version") return false;
      if (error instanceof RequestError && error.code === "item_unavailable") {
        notices.showUnavailable(itemId);
        return false;
      }
      setClaimError({ itemId, participantId, message: requestErrorMessage(error) });
      return false;
    }
  }

  async function setShareMember(itemId: string, participantId: string, member: boolean) {
    if (!view || !connected || !canEditItemsOf(view, participantId)) return;
    setClaimError(null);
    try {
      await setRoomShareMember({ roomId, itemId, participantId, member });
    } catch (error) {
      haptics.error();
      setClaimError({ itemId, participantId, message: requestErrorMessage(error) });
    }
  }

  async function split(
    itemId: string,
    shares: AssignmentItemShare[],
    expectedItemRevision: number,
  ): Promise<boolean> {
    if (!hostCanEdit || shares.length === 0) return false;
    setSplitError(null);
    try {
      await setRoomItemClaims({ roomId, itemId, expectedItemRevision, shares });
      return true;
    } catch (error) {
      setSplitError({ itemId, message: requestErrorMessage(error) });
      return false;
    }
  }

  async function undoSwitch(before: RoomSnapshot, item: RoomItem, expectedItemRevision: number) {
    const { id: itemId, splitMode } = item;
    try {
      const reverted = await setRoomItemSplitMode({ roomId, itemId, expectedItemRevision, splitMode });
      const activeIds = new Set(
        reverted.room.participants.filter((participant) => !participant.removed).map((participant) => participant.id),
      );
      const restoreShares = splitMode === "per_unit" ? savedShares(before, itemId) : [];
      const shares = restoreShares.filter((share) => activeIds.has(share.participantId));
      if (shares.length === 0) return;
      await setRoomItemClaims({
        roomId,
        itemId,
        expectedItemRevision: roomItem(reverted.room, itemId).revision,
        shares,
      });
    } catch (error) {
      haptics.error();
      notices.showForMode(splitMode, requestErrorMessage(error));
    }
  }

  function announceSwitch(before: RoomSnapshot, after: RoomSnapshot, item: RoomItem, splitMode: ClaimMode) {
    const change = compareItemAmounts(before, after, item.id);
    const moved = change.ok ? change.value : { more: [], less: [], same: [] };
    const labels = participantNames(after);
    const message =
      splitMode === "per_unit"
        ? switchedToPerUnitNotice(item, namesFor(labels, moved.same))
        : switchedToSharedNotice(item, namesFor(labels, moved.more), namesFor(labels, moved.less));
    const undoRevision = roomItem(after, item.id).revision;
    notices.showWithAction(splitMode, message, {
      itemId: item.id,
      label: "Desfazer",
      run: () => undoSwitch(before, item, undoRevision),
    });
  }

  async function switchMode(
    itemId: string,
    splitMode: ClaimMode,
    expectedItemRevision: number,
  ): Promise<boolean> {
    if (!view || !hostCanEdit) return false;
    const before = view.room;
    const item = before.items.find((candidate) => candidate.id === itemId);
    if (!item) return false;
    setSplitError(null);
    try {
      const result = await setRoomItemSplitMode({ roomId, itemId, expectedItemRevision, splitMode });
      setClaimError((current) => (current?.itemId === itemId ? null : current));
      announceSwitch(before, result.room, item, splitMode);
      return true;
    } catch (error) {
      haptics.error();
      setSplitError({ itemId, message: requestErrorMessage(error) });
      return false;
    }
  }

  return {
    claimError,
    splitError,
    dismissSplitError: () => setSplitError(null),
    claim,
    setShareMember,
    split,
    switchMode,
  };
}

export type RoomClaims = ReturnType<typeof useRoomClaims>;

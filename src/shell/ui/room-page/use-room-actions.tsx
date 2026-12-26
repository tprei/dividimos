"use client";

import { Info } from "lucide-react";
import { useState } from "react";
import { cancelRoom, closeRoom } from "@/rooms/application/close-room";
import { inInviteTurn } from "@/rooms/application/invite-turn";
import { setRoomParticipantDone } from "@/rooms/application/mark-done";
import { removeRoomParticipant } from "@/rooms/application/remove-participant";
import { useRoomStore } from "@/rooms/application/room-store";
import { rotateRoomJoin } from "@/rooms/application/rotate-invite";
import { settleRoomEdits } from "@/rooms/application/save-item-edits";
import { roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import type { RoomEntry } from "./use-room-entry";
import type { RoomNotices } from "./use-room-notices";

export const LEFTOVERS_CHANGED = "A sala mudou. Confira o que está sem dono.";

export function isStale(error: unknown): boolean {
  return error instanceof RequestError && error.code === "stale_version";
}

/** The room once every choice is on the server, or null when one was refused and its notice must be read first. */
export async function settledRoom(roomId: string) {
  const outcome = await settleRoomEdits(roomId);
  if (outcome === "offline") throw new RequestError("network");
  if (outcome === "refused") return null;
  return useRoomStore.getState().rooms[roomId]?.view?.room ?? null;
}

/** What the host does to the room itself, plus the "I'm done" switch everyone has. */
export function useRoomActions(
  roomId: string,
  { setPageError, view }: RoomEntry,
  notices: RoomNotices,
  onClosed: () => void,
) {
  const [rotatingInvite, setRotatingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [pendingParticipantIds, setPendingParticipantIds] = useState<string[]>([]);
  const [closePending, setClosePending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [donePending, setDonePending] = useState(false);

  async function rotateInvite() {
    if (rotatingInvite) return;
    setRotatingInvite(true);
    setInviteError(null);
    try {
      await inInviteTurn(roomId, () => rotateRoomJoin(roomId));
    } catch (error) {
      setInviteError(requestErrorMessage(error));
    } finally {
      setRotatingInvite(false);
    }
  }

  async function removeParticipant(participantId: string) {
    if (!view || pendingParticipantIds.includes(participantId)) return;
    setPendingParticipantIds((current) => [...current, participantId]);
    setPageError(null);
    try {
      await inInviteTurn(roomId, async () => {
        const room = await settledRoom(roomId);
        if (!room) return;
        await removeRoomParticipant({ roomId, participantId, expectedRevision: room.revision });
        haptics.success();
      });
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setPendingParticipantIds((current) => current.filter((id) => id !== participantId));
    }
  }

  async function close() {
    if (!view || closePending) return;
    setClosePending(true);
    setPageError(null);
    try {
      const room = await settledRoom(roomId);
      if (!room) return;
      if (roomLeftoverItems(room).length > 0) {
        notices.show(<Info />, LEFTOVERS_CHANGED);
        return;
      }
      await closeRoom({ roomId, expectedRevision: room.revision });
      haptics.success();
      onClosed();
    } catch (error) {
      haptics.error();
      if (isStale(error)) notices.show(<Info />, LEFTOVERS_CHANGED);
      else setPageError(requestErrorMessage(error));
    } finally {
      setClosePending(false);
    }
  }

  async function cancel() {
    if (!view || cancelPending) return;
    setCancelPending(true);
    setPageError(null);
    try {
      const room = await settledRoom(roomId);
      if (!room) throw new RequestError("unknown");
      await cancelRoom({ roomId, expectedRevision: room.revision });
      haptics.success();
    } finally {
      setCancelPending(false);
    }
  }

  async function markDone(done: boolean) {
    if (view?.room.status !== "open" || donePending) return;
    setDonePending(true);
    try {
      if (!(await settledRoom(roomId))) return;
      await setRoomParticipantDone({ roomId, done });
    } catch (error) {
      haptics.error();
      notices.show(<Info />, requestErrorMessage(error));
    } finally {
      setDonePending(false);
    }
  }

  return {
    rotatingInvite,
    inviteError,
    rotateInvite,
    pendingParticipantIds,
    removeParticipant,
    closePending,
    close,
    cancelPending,
    cancel,
    donePending,
    markDone,
  };
}

export type RoomActions = ReturnType<typeof useRoomActions>;

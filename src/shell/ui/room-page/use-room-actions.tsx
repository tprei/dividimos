"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { cancelRoom, closeRoom } from "@/rooms/application/close-room";
import { setRoomParticipantDone } from "@/rooms/application/mark-done";
import { removeRoomParticipant } from "@/rooms/application/remove-participant";
import { rotateRoomJoin } from "@/rooms/application/rotate-invite";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import type { RoomEntry } from "./use-room-entry";
import type { RoomNotices } from "./use-room-notices";

/** What the host does to the room itself, plus the "I'm done" switch everyone has. */
export function useRoomActions(
  roomId: string,
  { connected, setPageError, view }: RoomEntry,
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
      await rotateRoomJoin(roomId);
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
      await removeRoomParticipant({ roomId, participantId, expectedRevision: view.room.revision });
      haptics.success();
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
      await closeRoom({ roomId, expectedRevision: view.room.revision });
      haptics.success();
      onClosed();
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setClosePending(false);
    }
  }

  async function cancel() {
    if (!view || cancelPending) return;
    setCancelPending(true);
    setPageError(null);
    try {
      await cancelRoom({ roomId, expectedRevision: view.room.revision });
      haptics.success();
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setCancelPending(false);
    }
  }

  async function markDone(done: boolean) {
    if (view?.room.status !== "open" || !connected || donePending) return;
    setDonePending(true);
    try {
      await setRoomParticipantDone({ roomId, done });
    } catch (error) {
      haptics.error();
      notices.show(<Check />, requestErrorMessage(error));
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

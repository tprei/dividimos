"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { acceptInvitation } from "@/groups/application/answer-invitation";
import { claimRoomGuest } from "@/rooms/application/claim-room-guest";
import { loadRoomCompletion } from "@/rooms/application/load-room-completion";
import type { RoomCompletion } from "@/rooms/domain/room";
import { currentSession } from "@/shared/backend/session";
import { RequestError, logSyncFailure, requestErrorMessage } from "@/shared/kernel/request-error";
import type { RoomEntry } from "./use-room-entry";

/** The recorded expense, and what this person can do with their part of it. */
export function useRoomCompletion(roomId: string, { setPageError, view }: RoomEntry) {
  const router = useRouter();
  const [completion, setCompletion] = useState<RoomCompletion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const finalizedRevision = view?.room.status === "finalized" ? view.room.revision : null;
  const key = `${finalizedRevision}:${attempt}`;
  const pending = finalizedRevision !== null && settledKey !== key;

  if (finalizedRevision === null && settledKey !== null) {
    setCompletion(null);
    setError(null);
    setSettledKey(null);
  }

  useEffect(() => {
    if (finalizedRevision === null) return;
    let active = true;
    // Each outcome is one update, so an error never shows before its retry can start.
    void loadRoomCompletion(roomId).then(
      (value) => {
        if (!active) return;
        setCompletion(value);
        setError(null);
        setSettledKey(key);
      },
      (loadError) => {
        if (!active) return;
        setError(requestErrorMessage(loadError));
        setSettledKey(key);
      },
    );
    return () => {
      active = false;
    };
  }, [finalizedRevision, key, roomId]);

  useEffect(() => {
    if (error === null || pending) return;
    const retry = () => setAttempt((current) => current + 1);
    const retryWhenVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retryWhenVisible);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retryWhenVisible);
    };
  }, [error, pending]);

  async function runAction() {
    if (!completion || actionPending) return;
    const { action } = completion;
    if (action.kind === "unavailable") return;
    if (action.kind === "sign_in") {
      router.push(`/auth?next=${encodeURIComponent(`/room/${roomId}`)}`);
      return;
    }
    const session = currentSession();
    setActionPending(true);
    setPageError(null);
    let leaving = false;
    try {
      if (action.kind === "claim_guest") {
        if (completion.guestBills === null) throw new RequestError("invalid_wire");
        const ack = await claimRoomGuest(roomId, completion.guestBills.changedAtSeq);
        if (!session.isCurrent()) return;
        const updated = await loadRoomCompletion(roomId);
        if (!session.isCurrent()) return;
        setCompletion(updated);
        leaving = true;
        router.push(`/app/bill/${ack.expenseId}`);
        return;
      }
      if (action.kind === "accept_invitation") {
        await acceptInvitation(action.groupId);
        if (!session.isCurrent()) return;
      }
      leaving = true;
      router.push(`/app/bill/${action.expenseId}`);
    } catch (actionError) {
      if (!session.isCurrent()) return;
      if (actionError instanceof RequestError && actionError.code === "account_locked") {
        leaving = true;
        router.push(`/auth/unlock?next=${encodeURIComponent(`/room/${roomId}`)}`);
        return;
      }
      if (actionError instanceof RequestError && actionError.code === "refund_changed") {
        const updated = await loadRoomCompletion(roomId).catch((loadError: unknown) => {
          logSyncFailure("[assignment-room] the bills could not be read again:", loadError);
          return null;
        });
        if (!session.isCurrent()) return;
        if (updated) setCompletion(updated);
      }
      setPageError(requestErrorMessage(actionError));
    } finally {
      if (!leaving) setActionPending(false);
    }
  }

  return {
    completion,
    error,
    pending,
    retry: () => setAttempt((current) => current + 1),
    actionPending,
    runAction,
  };
}

export type RoomCompletionState = ReturnType<typeof useRoomCompletion>;

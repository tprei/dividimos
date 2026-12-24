"use client";

import { useEffect, useState } from "react";
import { finalizeRoom, readRoomFinalizationRoutes } from "@/rooms/application/finalize-room";
import type { RoomFinalizationParticipant } from "@/rooms/domain/room";
import { buildAssignmentExpense } from "@/rooms/domain/room-division";
import {
  buildRoomFailureMessage,
  keepEligiblePayers,
  payerPayload,
  splitPaymentEqually,
  type RoomPayerDraft,
} from "@/rooms/domain/room-payers";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { preloadMiniature } from "@/shared/ui/miniature";
import type { RoomEntry } from "./use-room-entry";

/** The host closed the room and says who paid before the expense is recorded. */
export function useRoomReview(roomId: string, { accountId, view, setPageError }: RoomEntry) {
  const [routes, setRoutes] = useState<{ revision: number; list: RoomFinalizationParticipant[] } | null>(null);
  const [finalizePending, setFinalizePending] = useState(false);
  const [recordedHere, setRecordedHere] = useState(false);
  const [editingClosed, setEditingClosed] = useState(false);
  const [payers, setPayers] = useState<RoomPayerDraft[]>([]);
  const host = view?.role === "host" ? view : null;

  // Draft payers belong to one account; when it changes the next render must
  // already see an empty list, so this resets during render instead of one
  // committed frame later.
  const [payersAccountId, setPayersAccountId] = useState(accountId);
  if (payersAccountId !== accountId) {
    setPayersAccountId(accountId);
    setPayers([]);
    setRecordedHere(false);
  } else if (host && payers.length > 0) {
    const kept = keepEligiblePayers(host, payers);
    if (kept !== payers) setPayers(kept);
  }

  const closedRevision = host?.room.status === "closed" ? host.room.revision : null;
  useEffect(() => {
    if (closedRevision === null) return;
    preloadMiniature("notinha");
    let active = true;
    void readRoomFinalizationRoutes(roomId, closedRevision)
      .then((list) => {
        if (active) setRoutes({ revision: closedRevision, list });
      })
      .catch((error) => {
        if (active) setPageError(requestErrorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [closedRevision, roomId, setPageError]);

  function setPayerAmount(userId: string, amountCents: number) {
    setPayers((current) => {
      const rest = current.filter((payer) => payer.userId !== userId);
      return amountCents > 0 ? [...rest, { userId, amountCents }] : rest;
    });
  }

  async function finalize() {
    if (!host || finalizePending) return;
    const built = buildAssignmentExpense(host, payerPayload(host, payers));
    if (!built.ok) {
      setPageError(buildRoomFailureMessage(built.issue.code));
      return;
    }
    setFinalizePending(true);
    setRecordedHere(true);
    setPageError(null);
    try {
      await finalizeRoom({ roomId, expectedRevision: host.room.revision, payload: built.value });
      haptics.success();
      setPayers([]);
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setFinalizePending(false);
    }
  }

  return {
    editingClosed,
    setEditingClosed,
    routes: routes !== null && routes.revision === view?.room.revision ? routes.list : null,
    finalizePending,
    finalize,
    /** The host recorded the expense on this screen, just now. */
    recordedHere,
    payers,
    setPayerFull: (userId: string) => {
      if (host) setPayers([{ userId, amountCents: host.room.totalCents }]);
    },
    splitEqually: (userIds: string[]) => {
      const split = view && splitPaymentEqually(view.room.totalCents, userIds);
      if (split) setPayers(split);
    },
    setPayerAmount,
    removePayer: (userId: string) => setPayers((current) => current.filter((payer) => payer.userId !== userId)),
  };
}

export type RoomReviewState = ReturnType<typeof useRoomReview>;

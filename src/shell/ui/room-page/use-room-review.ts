"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PayerStoreActions } from "@/expenses/ui/division/use-payer-split";
import { finalizeRoom, readRoomFinalizationRoutes } from "@/rooms/application/finalize-room";
import { mayBeLostResponse } from "@/rooms/application/load-room";
import { loadRoomGroup } from "@/rooms/application/load-room-group";
import type { RoomFinalizationParticipant } from "@/rooms/domain/room";
import { buildAssignmentExpense } from "@/rooms/domain/room-division";
import type { KnownRoomGuest, RoomGuest, RoomGuestPicks } from "@/rooms/domain/room-guests";
import {
  buildRoomFailureMessage,
  keepEligiblePayers,
  payerPayload,
  splitPaymentEqually,
  type RoomPayerDraft,
} from "@/rooms/domain/room-payers";
import { haptics } from "@/shared/device/haptics";
import { logSyncFailure, requestErrorMessage } from "@/shared/kernel/request-error";
import { preloadMiniature } from "@/shared/ui/miniature";
import type { RoomEntry } from "./use-room-entry";

const FIRST_RETRY_MS = 250;
const SLOWEST_RETRY_MS = 4_000;
const NO_PICKS: RoomGuestPicks = new Map();

/** The host closed the room and says who paid before the expense is recorded. */
export function useRoomReview(roomId: string, { accountId, view, setPageError }: RoomEntry) {
  const [routesRead, setRoutesRead] = useState<{
    revision: number;
    list: RoomFinalizationParticipant[] | null;
    error: string | null;
  } | null>(null);
  const [finalizePending, setFinalizePending] = useState(false);
  const [recordedHere, setRecordedHere] = useState(false);
  const [editingClosed, setEditingClosed] = useState(false);
  const [payers, setPayers] = useState<RoomPayerDraft[]>([]);
  const [guestPicks, setGuestPicks] = useState(NO_PICKS);
  const host = view?.role === "host" ? view : null;

  // Draft payers belong to one account; when it changes the next render must
  // already see an empty list, so this resets during render instead of one
  // committed frame later.
  const [payersAccountId, setPayersAccountId] = useState(accountId);
  if (payersAccountId !== accountId) {
    setPayersAccountId(accountId);
    setPayers([]);
    setGuestPicks(NO_PICKS);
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
    let nextRead: ReturnType<typeof setTimeout> | undefined;
    const readRoutes = async (retryMs: number) => {
      try {
        const list = await readRoomFinalizationRoutes(roomId, closedRevision);
        if (!active) return;
        setRoutesRead({ revision: closedRevision, list, error: null });
      } catch (error) {
        if (!active) return;
        setRoutesRead((held) => ({
          revision: closedRevision,
          list: held?.revision === closedRevision ? held.list : null,
          error: requestErrorMessage(error),
        }));
        if (!mayBeLostResponse(error)) return;
        nextRead = setTimeout(() => void readRoutes(Math.min(retryMs * 2, SLOWEST_RETRY_MS)), retryMs);
      }
    };
    void readRoutes(FIRST_RETRY_MS);
    return () => {
      active = false;
      clearTimeout(nextRead);
    };
  }, [closedRevision, roomId]);

  const totalCents = host?.room.totalCents ?? 0;
  const setPayerFull = useCallback((userId: string) => setPayers([{ userId, amountCents: totalCents }]), [totalCents]);
  const splitEqually = useCallback(
    (userIds: string[]) => {
      const split = splitPaymentEqually(totalCents, userIds);
      if (split) setPayers(split);
    },
    [totalCents],
  );
  const setPayerAmount = useCallback((userId: string, amountCents: number) => {
    setPayers((current) => {
      const rest = current.filter((payer) => payer.userId !== userId);
      return amountCents > 0 ? [...rest, { userId, amountCents }] : rest;
    });
  }, []);
  const removePayerEntry = useCallback(
    (userId: string) => setPayers((current) => current.filter((payer) => payer.userId !== userId)),
    [],
  );
  const payerActions = useMemo<PayerStoreActions>(
    () => ({ setPayerFull, splitPaymentEqually: splitEqually, setPayerAmount, removePayerEntry }),
    [setPayerFull, splitEqually, setPayerAmount, removePayerEntry],
  );

  const pickGuest = useCallback(
    (participantId: string, known: KnownRoomGuest | null) =>
      setGuestPicks((picks) =>
        new Map(picks).set(participantId, known && { guestId: known.guest.id, claimed: known.claimer !== null }),
      ),
    [],
  );

  async function finalize(guests: readonly RoomGuest[]) {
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
      await finalizeRoom({
        roomId,
        expectedRevision: host.room.revision,
        payload: built.value,
        knownGuests: new Map(
          guests.flatMap(({ participantId, place }) =>
            place.kind === "known" ? [[participantId, { ...place.guest, claimed: place.claimer !== null }]] : [],
          ),
        ),
      });
      haptics.success();
      setPayers([]);
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
      // The group may have changed since the host said who is who, so the next try starts from what it is now.
      if (host.groupTarget.kind === "existing" && !mayBeLostResponse(error)) {
        await loadRoomGroup(host.groupTarget.groupId).catch((failure: unknown) =>
          logSyncFailure("[assignment-room] the group could not be read after a refusal:", failure),
        );
      }
    } finally {
      setFinalizePending(false);
    }
  }

  const shownRoutes = routesRead?.revision === view?.room.revision ? routesRead : null;

  return {
    editingClosed,
    setEditingClosed,
    routes: shownRoutes?.list ?? null,
    routesError: shownRoutes?.error ?? null,
    finalizePending,
    finalize,
    /** The host recorded the expense on this screen, just now. */
    recordedHere,
    payers,
    payerActions,
    guestPicks,
    pickGuest,
  };
}

export type RoomReviewState = ReturnType<typeof useRoomReview>;

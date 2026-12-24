"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { RoomBoard, type RoomBoardNotice } from "@/rooms/ui/board/room-board";
import { RoomBreakdown } from "@/rooms/ui/finished/room-breakdown";
import { RoomJoin, type RoomJoinIdentity } from "@/rooms/ui/join/room-join";
import { RoomLeftovers, type RoomLeftoverItemRevision } from "@/rooms/ui/board/room-leftovers";
import {
  buildRoomFailureMessage,
  RoomReview,
  type RoomPayerDraft,
} from "@/rooms/ui/review/room-review";
import { RoomSkeleton } from "@/rooms/ui/room-skeleton";
import { preloadMiniature } from "@/shared/ui/miniature";
import { SplitModeTag } from "@/expenses/ui/split-mode-tag";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { buildAssignmentExpense } from "@/rooms/domain/room-division";
import { leftoverClaimedNotice, switchedToPerUnitNotice, switchedToSharedNotice } from "@/rooms/domain/room-notices";
import { compareItemAmounts, projectRoomMoney } from "@/rooms/domain/room-preview";
import { roomLeftoverItems, takenLeftovers } from "@/rooms/domain/room-leftovers";
import { buildRoomUrl } from "@/rooms/domain/room-link";
import { formatRoomTicks } from "@/rooms/domain/claim-quantity";
import { allocateEvenly } from "@/shared/kernel/allocation";
import type {
  RoomFinalizationParticipant,
  AssignmentItemShare,
  RoomCompletion,
  RoomItem,
  RoomSnapshot,
  RoomView,
} from "@/rooms/domain/room";
import { displayNames } from "@/people/domain/display-name";
import { startRoomRealtime } from "@/rooms/application/watch-room";
import { acceptInvitation } from "@/groups/application/answer-invitation";
import { finalizeRoom, readRoomFinalizationRoutes } from "@/rooms/application/finalize-room";
import { rotateRoomJoin } from "@/rooms/application/rotate-invite";
import { claimRoomGuest } from "@/rooms/application/claim-room-guest";
import { loadRoomCompletion } from "@/rooms/application/load-room-completion";
import { captureRoomLink, getRoomJoinToken } from "@/rooms/application/room-invite";
import { removeRoomParticipant } from "@/rooms/application/remove-participant";
import { cancelRoom, closeRoom } from "@/rooms/application/close-room";
import { setRoomParticipantDone } from "@/rooms/application/mark-done";
import { splitRoomLeftovers } from "@/rooms/application/divide-leftovers";
import {
  setRoomClaim,
  setRoomItemClaims,
  setRoomItemSplitMode,
  setRoomShareMember,
} from "@/rooms/application/claim-item";
import { joinRoom, getRoomJoinAccount } from "@/rooms/application/join-room";
import { loadRoom } from "@/rooms/application/load-room";
import { getRoomMemberToken } from "@/rooms/infrastructure/room-credentials";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { useRoomStore } from "@/rooms/application/room-store";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { ExpensePayerPayload } from "@/ledger/domain/expense-record";
import { currentSession } from "@/shared/backend/session";

interface RoomPageClientProps {
  roomId: string;
}

function activeRoomParticipants(view: Extract<RoomView, { role: "host" }>) {
  return view.room.participants
    .map((participant, snapshotIndex) => ({ participant, snapshotIndex }))
    .filter(({ participant }) => !participant.removed)
    .sort((left, right) =>
      left.participant.ordinal === right.participant.ordinal
        ? left.snapshotIndex - right.snapshotIndex
        : left.participant.ordinal - right.participant.ordinal,
    );
}

function roomPayerPayload(
  view: Extract<RoomView, { role: "host" }>,
  payers: RoomPayerDraft[],
): ExpensePayerPayload[] {
  const refByParticipantId = new Map(
    view.participantRefs.map((entry) => [entry.participantId, entry.ref]),
  );
  const participantIndexes = new Map<string, number>();
  let participantIndex = 0;
  for (const { participant } of activeRoomParticipants(view)) {
    const ref = refByParticipantId.get(participant.id);
    if (!participant.isGuest && ref?.kind === "user" && ref.userId.length > 0) {
      participantIndexes.set(ref.userId, participantIndex);
    }
    participantIndex += 1;
  }
  return payers.flatMap((payer) => {
    const index = participantIndexes.get(payer.userId);
    return index === undefined ? [] : [{ participantIndex: index, amountCents: payer.amountCents }];
  });
}

function completionActionLabel(completion: RoomCompletion): string | undefined {
  switch (completion.action.kind) {
    case "view_expense":
      return "Ver conta";
    case "accept_invitation":
      return "Aceitar convite e ver conta";
    case "claim_guest":
      return "Vincular minha parte e ver conta";
    case "sign_in":
      return "Entrar para vincular minha parte";
    case "unavailable":
      return undefined;
  }
}

function canEditParticipantItems(view: RoomView, participantId: string): boolean {
  if (view.role === "participant") {
    return participantId === view.room.selfParticipantId && view.room.status === "open";
  }
  return view.room.status === "open" || view.room.status === "closed";
}

function roomItem(room: RoomSnapshot, itemId: string): RoomItem {
  const item = room.items.find((candidate) => candidate.id === itemId);
  if (!item) throw new Error(`Item ${itemId} is missing from the room snapshot`);
  return item;
}

function participantNames(room: RoomSnapshot): Map<string, string> {
  const active = room.participants
    .filter((participant) => !participant.removed)
    .map((participant) => ({ ...participant, name: participant.displayName }));
  return displayNames(active, { style: "short", viewerId: room.selfParticipantId });
}

function namesFor(labels: Map<string, string>, ids: string[]): string[] {
  return ids.flatMap((id) => {
    const name = labels.get(id);
    return name === undefined ? [] : [name];
  });
}

function remainingTicksFor(room: RoomSnapshot, itemId: string): number {
  const projection = projectRoomMoney(room);
  return projection.ok ? projection.value.byItem[itemId].remainingTicks : 0;
}

function savedShares(room: RoomSnapshot, itemId: string): AssignmentItemShare[] {
  return room.claims
    .filter((claim) => claim.itemId === itemId && claim.ticks > 0)
    .map(({ participantId, ticks }) => ({ participantId, ticks }));
}

function RoomPageContent({ roomId }: RoomPageClientProps) {
  const router = useRouter();
  const accountId = useAppStore((state) => state.me?.id ?? null);
  const accountName = useAppStore((state) => state.me?.name ?? null);
  const entry = useRoomStore((state) => state.rooms[roomId]);
  const [fragmentReady, setFragmentReady] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const inviteFragmentRef = useRef<string | null | undefined>(undefined);
  const [joinPending, setJoinPending] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<RequestError | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [finalizationRoutes, setFinalizationRoutes] = useState<{ revision: number; routes: RoomFinalizationParticipant[] } | null>(null);
  const [claimError, setClaimError] = useState<{
    itemId: string;
    participantId: string;
    message: string;
  } | null>(null);
  const [splitError, setSplitError] = useState<{ itemId: string; message: string } | null>(null);
  const [notice, setNotice] = useState<RoomBoardNotice | null>(null);
  const noticeIdRef = useRef(0);
  const leftoverNoticeQueueRef = useRef<RoomBoardNotice[]>([]);
  const [leftoversOpen, setLeftoversOpen] = useState(false);
  const [leftoversPending, setLeftoversPending] = useState(false);
  const [leftoversError, setLeftoversError] = useState<string | null>(null);
  const leftoversSplitRef = useRef(false);
  const [donePending, setDonePending] = useState(false);
  const [pendingParticipantIds, setPendingParticipantIds] = useState<string[]>([]);
  const [rotatingInvite, setRotatingInvite] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<RoomJoinIdentity>({ status: "loading" });
  const [identityRetry, setIdentityRetry] = useState(0);
  const inviteRequestRef = useRef<{ roomId: string; requested: boolean } | null>(null);
  const [closePending, setClosePending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [finalizePending, setFinalizePending] = useState(false);
  const [recordedHere, setRecordedHere] = useState(false);
  const [editingClosed, setEditingClosed] = useState(false);
  const [payers, setPayers] = useState<RoomPayerDraft[]>([]);
  const [completion, setCompletion] = useState<RoomCompletion | null>(null);
  const [completionPending, setCompletionPending] = useState(false);
  const [completionActionPending, setCompletionActionPending] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [completionAttempt, setCompletionAttempt] = useState(0);
  // Draft payers belong to one room and one account; when either changes the
  // next render must already see an empty list, so this resets during render
  // instead of one committed frame later.
  const payerIdentity = `${roomId}:${accountId ?? ""}`;
  const [lastPayerIdentity, setLastPayerIdentity] = useState(payerIdentity);
  if (payerIdentity !== lastPayerIdentity) {
    setLastPayerIdentity(payerIdentity);
    setPayers([]);
    setRecordedHere(false);
  }

  useEffect(() => {
    const fragmentToken =
      inviteFragmentRef.current === undefined
        ? captureRoomLink(roomId)
        : inviteFragmentRef.current;
    inviteFragmentRef.current = fragmentToken;
    try {
      const memberToken = getRoomMemberToken(roomId);
      const hostJoinToken = getRoomJoinToken(roomId);
      if (fragmentToken && memberToken === null && hostJoinToken === null) {
        setInviteToken(fragmentToken);
      }
    } catch (error) {
      setPageError(requestErrorMessage(error));
    }
    if (inviteRequestRef.current?.roomId !== roomId) {
      inviteRequestRef.current = {
        roomId,
        requested: new URLSearchParams(window.location.search).get("invite") === "1",
      };
    }
    if (inviteRequestRef.current.requested) setInviteOpen(true);
    const params = new URLSearchParams(window.location.search);
    const hadInviteParam = params.get("invite") !== null;
    params.delete("invite");
    const query = params.toString();
    if (window.location.hash || hadInviteParam) {
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }
    setFragmentReady(true);
  }, [roomId]);

  useEffect(() => {
    void useAppStore.persist.rehydrate();
    return attachAuthListener(
      () => setPageError("Sua sessão mudou. Abra o convite novamente para continuar."),
      (error) => setPageError(requestErrorMessage(error)),
    );
  }, []);

  useEffect(() => {
    if (!fragmentReady) return;
    let memberToken: string | null;
    try {
      memberToken = getRoomMemberToken(roomId);
    } catch (error) {
      setPageError(requestErrorMessage(error));
      return;
    }
    if (inviteToken && memberToken === null) return;
    let active = true;
    let stopRealtime: (() => void) | null = null;
    setPageError(null);
    setLoadFailure(null);
    void loadRoom(roomId)
      .then(() => {
        if (active) stopRealtime = startRoomRealtime(roomId);
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof RequestError && error.code === "network") setLoadFailure(error);
        else setPageError(requestErrorMessage(error));
      });
    return () => {
      active = false;
      stopRealtime?.();
    };
  }, [accountId, fragmentReady, inviteToken, loadAttempt, roomId]);

  const view = entry?.view ?? null;
  useEffect(() => {
    if (!view || view.role !== "host") return;
    const refsByParticipantId = new Map(
      view.participantRefs.map((entry) => [entry.participantId, entry.ref]),
    );
    const eligibleIds = new Set(
      activeRoomParticipants(view).flatMap(({ participant }) => {
        const ref = refsByParticipantId.get(participant.id);
        return !participant.isGuest && ref?.kind === "user" && ref.userId.length > 0
          ? [ref.userId]
          : [];
      }),
    );
    setPayers((current) => {
      const next = current.filter(
        (payer) =>
          eligibleIds.has(payer.userId) &&
          Number.isSafeInteger(payer.amountCents) &&
          payer.amountCents > 0,
      );
      return next.length === current.length ? current : next;
    });
  }, [view]);

  const closedHostRevision =
    view?.role === "host" && view.room.status === "closed" ? view.room.revision : null;
  useEffect(() => {
    if (closedHostRevision === null) return;
    preloadMiniature("notinha");
    let active = true;
    void readRoomFinalizationRoutes(roomId, closedHostRevision)
      .then((routes) => {
        if (active) setFinalizationRoutes({ revision: closedHostRevision, routes });
      })
      .catch((error) => {
        if (active) setPageError(requestErrorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [closedHostRevision, roomId]);

  const onLeftoverRoomChange = useEffectEvent(
    (before: RoomSnapshot, after: RoomSnapshot) => {
      const listedIds = roomLeftoverItems(before).map(({ item }) => item.id);
      const queued = takenLeftovers(before, after, listedIds).flatMap((taken): RoomBoardNotice[] => {
        const item = roomItem(before, taken.itemId);
        const name = participantNames(after).get(taken.participantId);
        if (name === undefined) return [];
        const id = nextNoticeId();
        return [
          {
            id,
            icon: <SplitModeTag mode={item.splitMode} variant="icon" size="sm" />,
            children: leftoverClaimedNotice(name, item),
            durationMs: 4000,
            onDone: () => finishLeftoverNotice(id),
          },
        ];
      });
      if (queued.length === 0) return;
      leftoverNoticeQueueRef.current.push(...queued);
      setNotice(leftoverNoticeQueueRef.current.at(0) ?? null);
    },
  );

  useEffect(() => {
    if (!leftoversOpen) return;
    return useRoomStore.subscribe((state, previous) => {
      if (leftoversSplitRef.current) return;
      const before = previous.rooms[roomId]?.view?.room;
      const after = state.rooms[roomId]?.view?.room;
      if (!before || !after || before === after) return;
      onLeftoverRoomChange(before, after);
    });
  }, [leftoversOpen, roomId]);

  // "Edit claims" is only meaningful for the current closing; a new status
  // must land back on the review screen in the same render it appears.
  const roomStatus = view?.room.status ?? null;
  const [lastRoomStatus, setLastRoomStatus] = useState(roomStatus);
  if (roomStatus !== lastRoomStatus) {
    setLastRoomStatus(roomStatus);
    setEditingClosed(false);
    setLeftoversOpen(false);
    setNotice(null);
  }

  const wasGuestRef = useRef(false);

  useEffect(() => {
    if (view?.role === "participant") {
      wasGuestRef.current = true;
      return;
    }
    if (!view && wasGuestRef.current) {
      setPageError((current) => current ?? "Seu acesso foi removido.");
    }
  }, [view]);
  useEffect(() => {
    if (!fragmentReady || !inviteToken || view) return;
    setIdentity({ status: "loading" });
    let disposed = false;
    const session = currentSession();
    getRoomJoinAccount()
      .then((account) => {
        if (disposed || !session.isCurrent()) return;
        if (!account) {
          setIdentity({ status: "guest" });
          return;
        }
        const name = accountId === account.id ? accountName : null;
        setIdentity({ status: "account", name });
      })
      .catch((error: unknown) => {
        if (disposed || !session.isCurrent()) return;
        setIdentity({ status: "error", message: requestErrorMessage(error) });
      });
    return () => {
      disposed = true;
    };
  }, [
    accountId,
    accountName,
    fragmentReady,
    identityRetry,
    inviteToken,
    roomId,
    view,
  ]);

  useEffect(() => {
    if (view?.room.status !== "finalized") {
      setCompletion(null);
      setCompletionPending(false);
      setCompletionError(null);
      return;
    }
    let active = true;
    setCompletionPending(true);
    void loadRoomCompletion(roomId)
      .then((value) => {
        if (!active) return;
        setCompletion(value);
        setCompletionError(null);
      })
      .catch((error) => {
        if (!active) return;
        setCompletionError(requestErrorMessage(error));
      })
      .finally(() => {
        if (active) setCompletionPending(false);
      });
    return () => {
      active = false;
    };
  }, [completionAttempt, roomId, view?.room.status, view?.room.revision]);

  useEffect(() => {
    if (completionError === null || completionPending) return;
    const retryCompletion = () => setCompletionAttempt((attempt) => attempt + 1);
    window.addEventListener("online", retryCompletion);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") retryCompletion();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("online", retryCompletion);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [completionError, completionPending]);

  let joinUrl: string | null = null;
  if (view?.role === "host") {
    try {
      const token = getRoomJoinToken(roomId);
      joinUrl = token ? buildRoomUrl(roomId, token) : null;
    } catch {
      joinUrl = null;
    }
  }

  async function handleJoin(displayName: string) {
    if (!inviteToken || joinPending) return;
    setJoinPending(true);
    setPageError(null);
    try {
      await joinRoom({ roomId, joinToken: inviteToken, displayName });
      setInviteToken(null);
    } catch (error) {
      setPageError(requestErrorMessage(error));
    } finally {
      setJoinPending(false);
    }
  }

  async function handleClaim(
    itemId: string,
    participantId: string,
    ticks: number,
    expectedItemRevision?: number,
  ): Promise<boolean> {
    if (!view || !entry?.connected) return false;
    const target = view.room.participants.find((participant) => participant.id === participantId);
    if (!target || target.removed) return false;
    if (!canEditParticipantItems(view, participantId)) return false;
    const item = view.room.items.find((candidate) => candidate.id === itemId);
    if (!item) return false;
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
        showUnavailableNotice(itemId);
        return false;
      }
      setClaimError({ itemId, participantId, message: requestErrorMessage(error) });
      return false;
    }
  }

  async function handleSplit(
    itemId: string,
    shares: AssignmentItemShare[],
    expectedItemRevision: number,
  ): Promise<boolean> {
    if (!view || !entry?.connected || view.role !== "host") return false;
    if (view.room.status !== "open" && view.room.status !== "closed") return false;
    if (shares.length === 0) return false;
    setSplitError(null);
    try {
      await setRoomItemClaims({ roomId, itemId, expectedItemRevision, shares });
      return true;
    } catch (error) {
      setSplitError({ itemId, message: requestErrorMessage(error) });
      return false;
    }
  }

  function nextNoticeId() {
    noticeIdRef.current += 1;
    return noticeIdRef.current;
  }

  function clearNotice(id: number) {
    setNotice((current) => (current?.id === id ? null : current));
  }

  function finishLeftoverNotice(id: number) {
    leftoverNoticeQueueRef.current = leftoverNoticeQueueRef.current.filter((queued) => queued.id !== id);
    setNotice(leftoverNoticeQueueRef.current.at(0) ?? null);
  }

  function resetLeftoverNotices() {
    leftoverNoticeQueueRef.current = [];
    setNotice(null);
  }

  function leaveClosedEditing() {
    setEditingClosed(false);
    setNotice(null);
  }

  function showUnavailableNotice(itemId: string) {
    const latest = useRoomStore.getState().rooms[roomId]?.view;
    const remaining = latest ? remainingTicksFor(latest.room, itemId) : 0;
    const id = nextNoticeId();
    setNotice({
      id,
      icon: <SplitModeTag mode="per_unit" variant="icon" size="sm" />,
      children: remaining > 0
        ? `Não está mais disponível. Sobrou ${formatRoomTicks(remaining)}.`
        : "Alguém pegou antes de você.",
      durationMs: 4000,
      onDone: () => clearNotice(id),
    });
  }

  function showSplitSwitchNotice(
    before: RoomSnapshot,
    after: RoomSnapshot,
    item: RoomItem,
    splitMode: ClaimMode,
  ) {
    const change = compareItemAmounts(before, after, item.id);
    const moved = change.ok ? change.value : { more: [], less: [], same: [] };
    const labels = participantNames(after);
    const children = splitMode === "per_unit"
      ? switchedToPerUnitNotice(item, namesFor(labels, moved.same))
      : switchedToSharedNotice(item, namesFor(labels, moved.more), namesFor(labels, moved.less));
    const id = nextNoticeId();
    const previousMode = item.splitMode;
    const undoRevision = roomItem(after, item.id).revision;
    const restoreShares = previousMode === "per_unit" ? savedShares(before, item.id) : [];
    const splitNotice = (actionPending: boolean): RoomBoardNotice => ({
      id,
      itemId: item.id,
      icon: <SplitModeTag mode={splitMode} variant="icon" size="sm" />,
      children,
      durationMs: 8000,
      onDone: () => clearNotice(id),
      actionLabel: "Desfazer",
      actionPending,
      onAction: () => {
        if (useRoomStore.getState().rooms[roomId]?.pendingItemIds.includes(item.id)) return;
        setNotice(splitNotice(true));
        void undoSplitSwitch(item.id, previousMode, undoRevision, restoreShares).finally(() => clearNotice(id));
      },
    });
    setNotice(splitNotice(false));
  }

  async function undoSplitSwitch(
    itemId: string,
    splitMode: ClaimMode,
    expectedItemRevision: number,
    restoreShares: AssignmentItemShare[],
  ) {
    try {
      const reverted = await setRoomItemSplitMode({ roomId, itemId, expectedItemRevision, splitMode });
      const activeIds = new Set(
        reverted.room.participants.filter((participant) => !participant.removed).map((participant) => participant.id),
      );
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
      const id = nextNoticeId();
      setNotice({
        id,
        icon: <SplitModeTag mode={splitMode} variant="icon" size="sm" />,
        children: requestErrorMessage(error),
        durationMs: 4000,
        onDone: () => clearNotice(id),
      });
    }
  }

  async function handleShareMember(itemId: string, participantId: string, member: boolean) {
    if (!view || !entry?.connected || !canEditParticipantItems(view, participantId)) return;
    setClaimError(null);
    try {
      await setRoomShareMember({ roomId, itemId, participantId, member });
    } catch (error) {
      haptics.error();
      setClaimError({ itemId, participantId, message: requestErrorMessage(error) });
    }
  }

  async function handleSwitchSplitMode(
    itemId: string,
    splitMode: ClaimMode,
    expectedItemRevision: number,
  ): Promise<boolean> {
    if (!view || !entry?.connected || view.role !== "host") return false;
    if (view.room.status !== "open" && view.room.status !== "closed") return false;
    const before = view.room;
    const item = before.items.find((candidate) => candidate.id === itemId);
    if (!item) return false;
    setSplitError(null);
    try {
      const result = await setRoomItemSplitMode({ roomId, itemId, expectedItemRevision, splitMode });
      setClaimError((current) => (current?.itemId === itemId ? null : current));
      showSplitSwitchNotice(before, result.room, item, splitMode);
      return true;
    } catch (error) {
      haptics.error();
      setSplitError({ itemId, message: requestErrorMessage(error) });
      return false;
    }
  }

  async function handleRotateInvite() {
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

  async function handleRemoveParticipant(participantId: string) {
    if (!view || pendingParticipantIds.includes(participantId)) return;
    setPendingParticipantIds((current) => [...current, participantId]);
    setPageError(null);
    try {
      await removeRoomParticipant({
        roomId,
        participantId,
        expectedRevision: view.room.revision,
      });
      haptics.success();
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setPendingParticipantIds((current) => current.filter((id) => id !== participantId));
    }
  }

  async function handleClose() {
    if (!view || closePending) return;
    setClosePending(true);
    setPageError(null);
    try {
      await closeRoom({ roomId, expectedRevision: view.room.revision });
      haptics.success();
      setEditingClosed(false);
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setClosePending(false);
    }
  }

  async function handleCancel() {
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
  function openLeftovers() {
    resetLeftoverNotices();
    setLeftoversError(null);
    setLeftoversOpen(true);
  }

  function leaveLeftovers() {
    resetLeftoverNotices();
    setLeftoversError(null);
    setLeftoversOpen(false);
  }

  async function handleSplitLeftovers(items: RoomLeftoverItemRevision[], participantIds: string[]) {
    if (!view || !entry?.connected || view.role !== "host" || leftoversPending) return;
    if (view.room.status !== "open") return;
    setLeftoversPending(true);
    setLeftoversError(null);
    leftoversSplitRef.current = true;
    try {
      await splitRoomLeftovers({ roomId, items, participantIds });
      haptics.success();
      leaveLeftovers();
    } catch (error) {
      haptics.error();
      setLeftoversError(requestErrorMessage(error));
    } finally {
      leftoversSplitRef.current = false;
      setLeftoversPending(false);
    }
  }

  async function handleDoneChange(done: boolean) {
    if (!view || !entry?.connected || view.room.status !== "open" || donePending) return;
    setDonePending(true);
    try {
      await setRoomParticipantDone({ roomId, done });
    } catch (error) {
      haptics.error();
      const id = nextNoticeId();
      setNotice({
        id,
        icon: <Check />,
        children: requestErrorMessage(error),
        durationMs: 4000,
        onDone: () => clearNotice(id),
      });
    } finally {
      setDonePending(false);
    }
  }

  function handleCreateBill() {
    const destination = "/app/bill/new";
    router.push(accountId ? destination : `/auth?next=${encodeURIComponent(destination)}`);
  }


  function handleSetPayerFull(userId: string) {
    if (!view || view.role !== "host") return;
    setPayers([{ userId, amountCents: view.room.totalCents }]);
  }

  function handleSplitPaymentEqually(userIds: string[]) {
    if (!view || userIds.length === 0) return;
    const amounts = allocateEvenly(view.room.totalCents, userIds.length);
    if (!amounts.ok) return;
    setPayers(
      userIds.map((userId, index) => ({ userId, amountCents: amounts.value[index] })),
    );
  }

  function handleSetPayerAmount(userId: string, amountCents: number) {
    setPayers((current) => {
      const rest = current.filter((payer) => payer.userId !== userId);
      return amountCents > 0 ? [...rest, { userId, amountCents }] : rest;
    });
  }

  function handleRemovePayerEntry(userId: string) {
    setPayers((current) => current.filter((payer) => payer.userId !== userId));
  }

  async function handleFinalize() {
    if (!view || view.role !== "host" || finalizePending) return;
    const payerPayload = roomPayerPayload(view, payers);
    const built = buildAssignmentExpense(view, payerPayload);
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
        expectedRevision: view.room.revision,
        payload: built.value,
      });
      haptics.success();
      setPayers([]);
    } catch (error) {
      haptics.error();
      setPageError(requestErrorMessage(error));
    } finally {
      setFinalizePending(false);
    }
  }

  async function handleCompletionAction() {
    if (!completion || completionActionPending) return;
    const action = completion.action;
    if (action.kind === "unavailable") return;
    if (action.kind === "sign_in") {
      router.push(`/auth?next=${encodeURIComponent(`/room/${roomId}`)}`);
      return;
    }
    const session = currentSession();
    setCompletionActionPending(true);
    setPageError(null);
    let leaving = false;
    try {
      if (action.kind === "claim_guest") {
        const ack = await claimRoomGuest(roomId);
        if (!session.isCurrent()) return;
        const updated = await loadRoomCompletion(roomId);
        if (!session.isCurrent()) return;
        setCompletion(updated);
        leaving = true;
        router.push(`/app/bill/${ack.expenseId}`);
      } else if (action.kind === "accept_invitation") {
        await acceptInvitation(action.groupId);
        if (!session.isCurrent()) return;
        leaving = true;
        router.push(`/app/bill/${action.expenseId}`);
      } else if (action.kind === "view_expense") {
        leaving = true;
        router.push(`/app/bill/${action.expenseId}`);
      }
    } catch (error) {
      setPageError(requestErrorMessage(error));
    } finally {
      if (!leaving) setCompletionActionPending(false);
    }
  }


  if (!fragmentReady) return <RoomSkeleton />;

  if (inviteToken && !view) {
    return (
      <main className="min-h-full bg-background px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-8">
        <RoomJoin
          identity={identity}
          onRetryIdentity={() => setIdentityRetry((current) => current + 1)}
          pending={joinPending}
          errorMessage={pageError}
          onJoin={handleJoin}
          onBack={() => router.back()}
        />
      </main>
    );
  }

  if (!view) {
    if (loadFailure && !pageError) {
      return (
        <main className="flex min-h-full items-center justify-center">
          <SyncErrorState
            message={requestErrorMessage(loadFailure)}
            onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
          />
        </main>
      );
    }
    if (!pageError) return <RoomSkeleton />;
    return (
      <main className="flex min-h-full items-center justify-center px-4 py-8">
        <section className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-5 text-center">
          <h1 className="font-heading text-xl font-semibold">Convite inválido ou acesso expirado</h1>
          <p role="alert" className="text-sm text-muted-foreground">{pageError}</p>
          <Button type="button" className="w-full" onClick={handleCreateBill}>
            Criar outra sala
          </Button>
          <Button type="button" variant="outline" className="w-full" onClick={() => router.back()}>
            Voltar
          </Button>

        </section>
      </main>
    );
  }

  if (view.room.status === "finalized") {
    if (completion === null) {
      if (completionError === null) return <RoomSkeleton />;
      return (
        <main className="flex min-h-full items-center justify-center px-4 py-8">
          <section className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-5 text-center">
            {pageError && <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{pageError}</p>}
            <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{completionError}</p>
            <Button
              type="button"
              className="w-full"
              pending={completionPending}
              onClick={() => setCompletionAttempt((attempt) => attempt + 1)}
            >
              Tentar de novo
            </Button>
          </section>
        </main>
      );
    }
    const hostFirstName = view.room.participants.find((participant) => participant.ordinal === 0)?.displayName.trim().split(/\s+/)[0];
    return (
      <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
        {pageError && <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{pageError}</p>}
        {completionError && <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{completionError}</p>}
        {completionPending && <p role="status" className="text-sm text-muted-foreground">Atualizando sua parte...</p>}
        <RoomBreakdown
          bill={completion.bill}
          selfParticipantIndex={completion.selfParticipantIndex}
          heading={view.role === "host" ? "Conta registrada" : hostFirstName ? `${hostFirstName} encerrou a sala` : "Sala encerrada"}
          actionLabel={completionActionLabel(completion)}
          actionDisabled={completionPending}
          actionPending={completionActionPending}
          onAction={completion.action.kind === "unavailable" ? undefined : handleCompletionAction}
          justRecorded={recordedHere}
        />
      </main>
    );
  }

  if (view.role === "host" && view.room.status === "closed" && !editingClosed) {
    return (
      <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
        {pageError && <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{pageError}</p>}
        <RoomReview
          view={view}
          routes={finalizationRoutes?.revision === view.room.revision ? finalizationRoutes.routes : null}
          pending={finalizePending}
          blockerMessage={
            !entry?.connected
              ? "Reconectando. Aguarde os dados atuais da sala."
              : entry.pendingItemIds.length > 0 || pendingParticipantIds.length > 0
                ? "Salvando uma alteração. Aguarde antes de registrar a conta."
                : null
          }
          payers={payers}
          onSetPayerFull={handleSetPayerFull}
          onSplitPaymentEqually={handleSplitPaymentEqually}
          onSetPayerAmount={handleSetPayerAmount}
          onRemovePayerEntry={handleRemovePayerEntry}
          onEditClaims={() => setEditingClosed(true)}
          onFinalize={handleFinalize}
        />
      </main>
    );
  }

  if (view.role === "host" && leftoversOpen && view.room.status === "open") {
    return (
      <>
        {pageError && <p role="alert" className="mx-auto mt-3 max-w-2xl rounded-xl border px-4 py-3 text-sm text-destructive-text">{pageError}</p>}
        <RoomLeftovers
          room={view.room}
          connected={entry?.connected ?? false}
          pending={leftoversPending}
          error={leftoversError}
          notice={notice}
          onBack={leaveLeftovers}
          onSplit={handleSplitLeftovers}
        />
      </>
    );
  }

  const boardError = pageError ?? completionError;
  return (
    <>
      {boardError && <p role="alert" className="mx-auto mt-3 max-w-2xl rounded-xl border px-4 py-3 text-sm text-destructive-text">{boardError}</p>}
      <RoomBoard
        view={view}
        connected={entry?.connected ?? false}
        joinUrl={joinUrl}
        pendingItemIds={entry?.pendingItemIds ?? []}
        claimError={claimError}
        splitError={splitError}
        activity={entry?.latestActivity ?? null}
        pendingParticipantIds={pendingParticipantIds}
        rotatingInvite={rotatingInvite}
        inviteOpen={inviteOpen}
        onInviteOpenChange={setInviteOpen}
        inviteError={inviteError}
        closePending={closePending}
        cancelPending={cancelPending}
        onBack={editingClosed ? leaveClosedEditing : () => router.back()}
        onReview={view.role === "host" && view.room.status === "closed" ? leaveClosedEditing : undefined}
        onClaim={handleClaim}
        onShareMember={(itemId, participantId, member) => void handleShareMember(itemId, participantId, member)}
        onSwitchSplitMode={handleSwitchSplitMode}
        notice={notice}
        onSplit={handleSplit}
        onDismissSplitError={() => setSplitError(null)}
        onRotateInvite={handleRotateInvite}
        onRemoveParticipant={handleRemoveParticipant}
        onClose={handleClose}
        onCancel={handleCancel}
        onCreateBill={handleCreateBill}
        donePending={donePending}
        onReviewLeftovers={openLeftovers}
        onDoneChange={(done) => void handleDoneChange(done)}
      />
    </>
  );
}

export function RoomPageClient({ roomId }: RoomPageClientProps) {
  return <RoomPageContent key={roomId} roomId={roomId} />;
}

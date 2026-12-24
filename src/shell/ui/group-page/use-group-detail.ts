"use client";

import { useReducedMotion } from "framer-motion";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { useInfoView } from "@/shared/ui/use-info-view";
import { useRetry } from "@/shared/ui/use-retry";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { useBackupOffer } from "@/keys/ui/backup/use-backup-offer";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { usePrefetchRoutes } from "@/shell/ui/group-page/use-prefetch-routes";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { rotateGroupIfRequired, rotationBlockerOf } from "@/keys/application/rotate-group-key";
import { loadGroup } from "@/groups/application/load-group";
import { loadOpenRooms } from "@/rooms/application/load-rooms";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import type { OpenRoom } from "@/rooms/domain/room";
import { isSoleAcceptedMember } from "@/shell/domain/group-detail";

const UNAVAILABLE_CODES: Record<string, true> = {
  not_a_member: true,
  group_not_found: true,
};

const TABS: Record<string, true> = { saldos: true, contas: true, membros: true };

const EMPTY_OPEN_ROOMS: OpenRoom[] = [];

export function useGroupDetail(groupId: string) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const reduced = useReducedMotion() ?? false;
  const { keyboardOpen } = useAppViewport();
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const hydrated = useAppStore((s) => s.hydrated);
  const meId = useAppStore((s) => s.me?.id ?? null);
  const handle = useAppStore((s) => s.me?.handle ?? null);
  const snapshot = useAppStore((s) => s.groups[groupId]);
  const [loadError, setLoadError] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [inviteAction, setInviteAction] = useState<"accept" | "decline" | null>(null);
  const [tab, setTab] = useState(requestedTab !== null && TABS[requestedTab] ? requestedTab : "saldos");
  const [showInvitePanel, setShowInvitePanel] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const departedRef = useRef(false);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const avatarButtonRef = useRef<HTMLButtonElement | null>(null);
  const openRoomsRefreshRef = useRef<string | null>(null);
  const { view, openProfile, closeProfile } = useInfoView({
    historyKey: "groupProfile",
    screenRef,
    mainFocusRef: avatarButtonRef,
    profileFocusSelector: '[data-slot="group-hero"] [aria-label="Voltar"]',
  });

  usePrefetchRoutes(useMemo(() => [`/app/bill/new?groupId=${groupId}`], [groupId]));

  const read = useAppStore((s) => s.reads[groupReadKey(groupId)] ?? IDLE_READ);
  const openRooms = useAppStore(
    (s) => s.openAssignmentRoomsByGroupId[groupId] ?? EMPTY_OPEN_ROOMS,
  );
  const rotationRequired = useKeyStore((s) => s.rotationRequiredGroupIds.includes(groupId));
  const locked = useKeyStore((s) => s.lockedGroupIds.includes(groupId));
  const moneyRead = useAppStore((s) => selectMoneyRead(s, groupId));
  const paintedExpenseCount = useAppStore((s) => s.expenseLists[groupId]?.ids.length ?? 0);
  const rotationBlocker = useKeyStore((s) => s.rotationBlockers[groupId]);
  const offer = useBackupOffer(meId !== null && handle !== null ? { id: meId, handle } : null);
  const showOffer = offer?.showAfterOrphanWrite;
  const offerPending = useKeyStore((s) => s.backupOfferGroupId === groupId);
  const soleMember = isSoleAcceptedMember(snapshot, meId);

  const load = useCallback(() => {
    return loadGroup(groupId).catch((e: unknown) => {
      if (e instanceof RequestError && UNAVAILABLE_CODES[e.code]) {
        // The group really is gone or we are no longer a member.
        setLoadError(true);
        return;
      }
      // Otherwise the read failed; only warn over data already on screen.
      if (useAppStore.getState().groups[groupId] !== undefined) {
        toast.error(requestErrorMessage(e));
      }
    });
  }, [groupId]);

  const { retrying, retryFailure, retry } = useRetry(load);

  const answerInvite = async (action: "accept" | "decline", answer: () => Promise<boolean>) => {
    setInviteAction(action);
    try {
      await answer();
    } finally {
      setInviteAction(null);
    }
  };

  const { pendingRoomId, openRoom } = useOpenGroupRoom(meId);

  useEffect(() => {
    if (!hydrated || snapshot || loadError || departedRef.current) return;
    // Only an unattempted read may start one. A completed read without a
    // snapshot means the group is gone; refetching would loop forever.
    if (read.status !== "idle") return;
    void load();
  }, [hydrated, snapshot, loadError, read.status, load]);

  useEffect(() => {
    if (!hydrated || snapshot === undefined || openRoomsRefreshRef.current === groupId) return;
    openRoomsRefreshRef.current = groupId;
    void loadOpenRooms(groupId);
  }, [hydrated, snapshot, groupId]);

  const rotate = useCallback(() => {
    setRotating(true);
    rotateGroupIfRequired(groupId).catch((error: unknown) => {
      if (rotationBlockerOf(error) === null) toast.error(requestErrorMessage(error));
    }).finally(() => setRotating(false));
  }, [groupId]);

  useEffect(() => {
    if (rotationRequired && (!locked || soleMember)) rotate();
  }, [locked, rotationRequired, rotate, soleMember]);

  useEffect(() => {
    if (!offerPending || !soleMember || !showOffer) return;
    useKeyStore.getState().setBackupOfferGroupId(null);
    showOffer();
  }, [offerPending, soleMember, showOffer]);

  return {
    router,
    hydrated,
    snapshot,
    loadError,
    read,
    retry,
    retrying,
    retryFailure,
    meId,
    reduced,
    keyboardOpen,
    accept,
    decline,
    pendingGroupId,
    inviteAction,
    answerInvite,
    declineDialog,
    departedRef,
    screenRef,
    avatarButtonRef,
    view,
    openProfile,
    closeProfile,
    tab,
    setTab,
    showInvitePanel,
    setShowInvitePanel,
    showInviteModal,
    setShowInviteModal,
    openRooms,
    pendingRoomId,
    openRoom,
    rotationBlocker,
    rotate,
    rotating,
    locked,
    moneyRead,
    paintedExpenseCount,
    offer,
  };
}

export type GroupDetailScreen = ReturnType<typeof useGroupDetail>;

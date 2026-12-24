"use client";

import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { Bot, MessageSquare, Share2, UserPlus, Users } from "lucide-react";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { useInfoView } from "@/shared/ui/use-info-view";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { KeyringRotationNotice } from "@/keys/ui/keyring-rotation-notice";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { useBackupOffer } from "@/keys/ui/backup/use-backup-offer";
import { GroupDetailSkeleton } from "@/shell/ui/group-page/group-detail-skeleton";
import { GroupExpensesSection } from "@/expenses/ui/list/group-expenses-section";
import { groupHeroLayoutId } from "@/groups/ui/profile/group-hero";
import { GroupInviteModal } from "@/groups/ui/invite/group-invite-modal";
import { InviteByHandlePanel } from "@/groups/ui/invite/group-invite-panel";
import { cn } from "@/shared/ui/cn";
import { GroupMembersSection } from "@/groups/ui/members/group-members-section";
import { GroupProfileView } from "@/shell/ui/group-page/group-profile-view";
import { PullReveal, PullScale } from "@/shared/ui/pull-reveal";
import { GroupUnavailable } from "@/groups/ui/group-unavailable";
import { GroupSettlementView } from "@/settlements/ui/balances/group-settlement-view";
import { OpenRoomsCard } from "@/rooms/ui/list/group-open-rooms-card";
import { NotificationPrompt } from "@/notifications/ui/notification-prompt";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { UnreadBadge } from "@/shared/ui/unread-badge";
import { ViewLayer, viewLayerVariants } from "@/shared/ui/view-layer";
import { haptics } from "@/shared/device/haptics";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { usePrefetchRoutes } from "@/shell/ui/group-page/use-prefetch-routes";
import { isBotGroup } from "@/groups/domain/bot-group";
import { fade, springs } from "@/shared/ui/animations";
import { LedgerError, ledgerErrorMessage } from "@/shared/kernel/request-error";
import { rotateGroupIfRequired, rotationBlockerOf } from "@/keys/application/rotate-group-key";
import { refreshGroup } from "@/groups/application/refresh-group";
import { refreshOpenAssignmentRooms } from "@/rooms/application/load-rooms";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { displayNames } from "@/people/domain/display-name";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import type { OpenAssignmentRoom } from "@/rooms/domain/room";

const UNAVAILABLE_CODES: Record<string, true> = {
  not_a_member: true,
  group_not_found: true,
};

const TABS: Record<string, true> = { saldos: true, contas: true, membros: true };

const mainContentVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { ...springs.reveal, delay: 0.04 } },
};

const MAIN_HINT = { idle: "Puxe para ver o grupo", armed: "Solte para ver o grupo" };
const PROFILE_HINT = { idle: "Puxe para voltar", armed: "Solte para voltar" };

const EMPTY_OPEN_ROOMS: OpenAssignmentRoom[] = [];

export function GroupDetailContent({ groupId }: { groupId: string }) {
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
  const [retrying, setRetrying] = useState(false);
  const [retryFailure, setRetryFailure] = useState<string | null>(null);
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
  const askForAccess = useAskForAccess();
  const locked = useKeyStore((s) => s.lockedGroupIds.includes(groupId));
  const moneyRead = useAppStore((s) => selectMoneyRead(s, groupId));
  const paintedExpenseCount = useAppStore((s) => s.expenseLists[groupId]?.ids.length ?? 0);
  const rotationBlocker = useKeyStore((s) => s.rotationBlockers[groupId]);
  const offer = useBackupOffer(meId !== null && handle !== null ? { id: meId, handle } : null);
  const showOffer = offer?.showAfterOrphanWrite;
  const offerPending = useKeyStore((s) => s.backupOfferGroupId === groupId);
  const soleMember = snapshot?.members.length === 1
    && snapshot.members[0].userId === meId && snapshot.members[0].status === "accepted";

  const load = useCallback(() => {
    return refreshGroup(groupId).catch((e: unknown) => {
      if (e instanceof LedgerError && UNAVAILABLE_CODES[e.code]) {
        // The group really is gone or we are no longer a member.
        setLoadError(true);
        return;
      }
      // Otherwise the read failed; only warn over data already on screen.
      if (useAppStore.getState().groups[groupId] !== undefined) {
        toast.error(ledgerErrorMessage(e));
      }
    });
  }, [groupId]);

  const retryLoad = (failure: string | null) => {
    setRetrying(true);
    setRetryFailure(failure);
    void load().finally(() => {
      setRetrying(false);
      setRetryFailure(null);
    });
  };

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
    void refreshOpenAssignmentRooms(groupId);
  }, [hydrated, snapshot, groupId]);

  const rotate = useCallback(() => {
    setRotating(true);
    rotateGroupIfRequired(groupId).catch((error: unknown) => {
      if (rotationBlockerOf(error) === null) toast.error(ledgerErrorMessage(error));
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

  const readPending = read.status === "idle" || read.status === "loading";
  const failure = read.status === "error" ? ledgerErrorMessage(new LedgerError(read.code)) : retryFailure;
  if (!hydrated || (!snapshot && !loadError && readPending && !retrying)) {
    return <GroupDetailSkeleton />;
  }

  // A failed read must not claim the group was deleted.
  if (!snapshot && !loadError && failure !== null) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <SyncErrorState
          message={failure}
          onRetry={() => retryLoad(failure)}
          retrying={retrying}
        />
      </div>
    );
  }

  if (loadError || !snapshot) {
    return <GroupUnavailable />;
  }

  const members = snapshot.members;
  const myMember = members.find((m) => m.userId === meId);
  const isPending = myMember?.status === "invited";
  const inviter = members.find(
    (m) => m.userId === (myMember?.invitedBy ?? snapshot.group.creatorId),
  );
  const inviterName = inviter?.user.name ?? "Alguém";
  const groupAvatar = (
    <GroupAvatar
      name={snapshot.group.name}
      avatar={snapshot.overview?.avatar}
      groupId={groupId}
      size="sm"
      eager
    />
  );

  if (isPending) {
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-9rem)] max-w-lg flex-col px-4 py-6">
        <ScreenHeader
          back
          leading={groupAvatar}
          title={snapshot.group.name}
          onBack={() => router.push("/app/groups")}
        />
        <div className="my-auto">
        <div className="mt-5 rounded-2xl gradient-primary p-5 text-gradient-foreground shadow-lg shadow-primary/20">
          <p className="text-sm text-gradient-foreground/80">Convite para o grupo</p>
          <p className="mt-2 text-2xl font-bold">{snapshot.group.name}</p>
          <div className="mt-3 flex gap-4 text-sm text-gradient-foreground/80">
            <span className="flex items-center gap-1">
              <Users className="size-3.5" />
              Convite de {inviterName}
            </span>
          </div>
        </div>
        <div className="mt-3 rounded-2xl border bg-card p-4 text-sm">
          {inviterName} convidou você para este grupo. Aceite para participar da conversa e dos acertos.
        </div>
        <div className="mt-3 flex gap-2">
          <Button
            variant="outline"
            className="flex-1 rounded-lg"
            disabled={pendingGroupId === groupId}
            pending={inviteAction === "decline"}
            pendingLabel="Recusando…"
            onClick={() => void answerInvite("decline", () => decline(groupId, {
              alwaysConfirm: true,
              onDeclined: () => router.replace("/app/groups"),
            }))}
          >
            Recusar
          </Button>
          <Button
            className="flex-1 rounded-lg"
            disabled={pendingGroupId === groupId}
            pending={inviteAction === "accept"}
            pendingLabel="Aceitando…"
            onClick={() => void answerInvite("accept", () => accept(groupId))}
          >
            Aceitar
          </Button>
        </div>
        </div>

        {declineDialog}
      </div>
    );
  }

  const accepted = members.filter((m) => m.status === "accepted");
  const isCreator = meId === snapshot.group.creatorId;
  const isAcceptedMember = accepted.some((m) => m.userId === meId);
  const canInvite = meId !== null && (isCreator || isAcceptedMember);
  const invitePanelOpen = showInvitePanel && canInvite && tab === "membros" && view === "main";
  const gestureEnabled = !keyboardOpen && !showInviteModal && !invitePanelOpen;
  const blockedMemberId = rotationBlocker?.memberId ?? null;
  const blockedMemberName = blockedMemberId === null
    ? null
    : displayNames(members.map((member) => member.user), { style: "short" }).get(blockedMemberId) ?? null;
  return (
    <PullReveal
      ref={screenRef}
      enabled={gestureEnabled}
      hint={view === "profile" ? PROFILE_HINT : MAIN_HINT}
      onPull={view === "profile" ? closeProfile : openProfile}
    >
      <LayoutGroup>
        <AnimatePresence mode="popLayout" initial={false}>
          {view === "profile" ? (
            <ViewLayer key="profile" variants={reduced ? fade : viewLayerVariants} initial="hidden" animate="visible" exit="exit">
              <GroupProfileView
                groupId={groupId}
                meId={meId}
                snapshot={snapshot}
                onClose={closeProfile}
                onDepart={() => { departedRef.current = true; }}
                onShowMembers={() => { setTab("membros"); closeProfile(); }}
              />
            </ViewLayer>
          ) : (
            <ViewLayer
              key="main"
              variants={reduced ? fade : viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="mx-auto max-w-lg px-4 pb-6 md:max-w-2xl [&>header]:px-0 [&>header_h1]:line-clamp-2"
            >
              <ScreenHeader
                back
                leading={
                  <button
                    type="button"
                    ref={avatarButtonRef}
                    aria-label="Ver perfil do grupo"
                    onClick={() => { haptics.tap(); openProfile(); }}
                    className="flex size-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <motion.span
                      layoutId={reduced ? undefined : groupHeroLayoutId(groupId)}
                      transition={springs.reveal}
                      className={cn("block", snapshot.overview?.avatar?.kind === "photo" && "avatar-circle")}
                    >
                      <PullScale>{groupAvatar}</PullScale>
                    </motion.span>
                  </button>
                }
                subtitle={`${accepted.length + snapshot.guests.length} pessoas`}
                title={snapshot.group.name}
                onBack={() => router.push("/app/groups")}
                onTitleClick={() => { haptics.tap(); openProfile(); }}
                titleClickLabel="Ver perfil do grupo"
                titleBadge={
                  isBotGroup(members, meId ?? "") ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-1 text-xs font-semibold text-gold">
                      <Bot className="size-3.5" aria-hidden="true" />
                      Grupo de bots
                    </span>
                  ) : null
                }
                action={
                  isAcceptedMember && (
                    <IconButton
                      aria-label="Conversa"
                      className="relative"
                      nativeButton={false}
                      role="link"
                      render={<Link href={`/app/groups/${groupId}/chat`} />}
                      onClick={() => haptics.tap()}
                    >
                      <MessageSquare className="size-5" />
                      {snapshot.unreadCount > 0 && <span aria-label={`${snapshot.unreadCount} mensagens não lidas`}><UnreadBadge count={snapshot.unreadCount} /></span>}
                    </IconButton>
                  )
                }
              />
              {rotationBlocker && (
                <KeyringRotationNotice blocker={rotationBlocker} memberName={blockedMemberName} retrying={rotating} onRetry={rotate} />
              )}
              {isGroupArchived(snapshot) && <ArchivedGroupBanner groupId={groupId} kind="group" />}
              {offer?.card && <div className="mt-5">{offer.card}</div>}

              {isAcceptedMember && meId !== null && !locked && moneyRead === "ready" && (
                <OpenRoomsCard
                  rooms={openRooms}
                  viewerId={meId}
                  pendingRoomId={pendingRoomId}
                  onOpenRoom={(room) => openRoom({ id: room.id, groupId, host: room.host })}
                />
              )}

              <motion.div variants={reduced ? fade : mainContentVariants} className="mt-5">
                {locked && <LockedGroupNotice onAsk={askForAccess} />}
                {!locked && <SegmentedControl aria-label="Seções do grupo" value={tab} onChange={setTab} options={[{ value: "saldos", label: "Saldos" }, { value: "contas", label: "Contas" }, { value: "membros", label: "Membros" }]} />}
                {!locked && tab === "saldos" && <div className="mt-4">
                  {moneyRead === "ready" ? (
                    <GroupSettlementView
                      groupId={groupId}
                      snapshot={snapshot}
                      meId={meId ?? ""}
                    />
                  ) : (
                    <MoneyReadState
                      status={retrying && moneyRead === "loading" ? "error" : moneyRead}
                      variant="card"
                      retrying={retrying}
                      onRetry={() => retryLoad(null)}
                    />
                  )}
                </div>}
                {!locked && tab === "contas" && <div className="mt-4 space-y-4">
                  {moneyRead === "ready" || (moneyRead === "loading" && paintedExpenseCount > 0) ? (
                    <GroupExpensesSection groupId={groupId} members={members} />
                  ) : (
                    <MoneyReadState
                      status={retrying && moneyRead === "loading" ? "error" : moneyRead}
                      variant="card"
                      retrying={retrying}
                      onRetry={() => retryLoad(null)}
                    />
                  )}
                </div>}
                {(locked || tab === "membros") && <div className="mt-4 space-y-4">
                  {canInvite && (
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        className="flex-1 gap-1.5"
                        onClick={() => { haptics.tap(); setShowInviteModal(true); }}
                        aria-label="Compartilhar link e QR code do grupo"
                      >
                        <Share2 className="size-4" />
                        Link e QR
                      </Button>
                      <Button
                        variant="outline"
                        className="flex-1 gap-1.5"
                        onClick={() => { haptics.tap(); setShowInvitePanel(!showInvitePanel); }}
                        aria-label="Convidar por @handle"
                      >
                        <UserPlus className="size-4" />
                        Por @handle
                      </Button>
                    </div>
                  )}
                  <AnimatePresence>
                    {showInvitePanel && canInvite && (
                      <InviteByHandlePanel
                        groupId={groupId}
                        members={members}
                        onClose={() => setShowInvitePanel(false)}
                        onInvited={() => setShowInvitePanel(false)}
                      />
                    )}
                  </AnimatePresence>
                  <GroupMembersSection
                    snapshot={snapshot}
                    meId={meId ?? ""}
                    onDepart={() => {
                      departedRef.current = true;
                    }}
                  />
                </div>}
              </motion.div>
              <motion.div variants={reduced ? fade : mainContentVariants} className="mt-6"><NotificationPrompt /></motion.div>

              <GroupInviteModal
                open={showInviteModal}
                onClose={() => setShowInviteModal(false)}
                groupId={groupId}
                groupName={snapshot.group.name}
              />
            </ViewLayer>
          )}
        </AnimatePresence>
      </LayoutGroup>
    </PullReveal>
  );
}

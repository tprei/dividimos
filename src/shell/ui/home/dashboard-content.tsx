"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { HomeOpenRoomsCard } from "@/rooms/ui/list/home-open-rooms-card";
import { useBackupOffer } from "@/keys/ui/backup/use-backup-offer";
import {
  selectHomeInvitations,
  selectHomeMode,
  selectHomeRecentBills,
  selectHomeRooms,
  selectShowFirstUseCard,
  type HomeInvitationItem,
} from "@/shell/ui/home/home-selectors";
import { InvitationsCard } from "@/shell/ui/home/invitations-card";
import { UserAvatar } from "@/people/ui/user-avatar";
import { debtAwaitingPix } from "@/settlements/domain/copied-pix";
import { firstNameOf } from "@/people/domain/display-name";
import { useCopiedCents } from "@/settlements/ui/pay/use-copied-cents";
import { formatBRL } from "@/shared/kernel/cents";
import { NudgeRow } from "@/shell/ui/home/nudge-row";
import { PromptRow } from "@/shell/ui/home/prompt-row";
import { DashboardSkeleton } from "@/shared/ui/skeleton";
import { useScreenHeaderActions, useScreenRefresh } from "@/shared/ui/screen-header-actions";
import { selectDebtRows } from "@/groups/domain/debts";
import { selectVaultOwnPix } from "@/settlements/application/keep-pix-shared";
import { useMe } from "@/people/ui/use-me";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { selectAggregateMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import {
  counterpartyDisplayNames,
  summarizeHomeBalance,
} from "@/shell/domain/home-balance";
import { useDashboardMoneyDialogs } from "@/shell/ui/home/use-dashboard-money-dialogs";
import { useDashboardNudge } from "@/shell/ui/home/use-dashboard-nudge";
import { DashboardHeader } from "@/shell/ui/home/dashboard-header";
import { DashboardBalanceSection } from "@/shell/ui/home/dashboard-balance-section";
import { DashboardDebtLists } from "@/shell/ui/home/dashboard-debt-lists";
import { DashboardRecentBills } from "@/shell/ui/home/dashboard-recent-bills";
import { DashboardMoneyDialogs } from "@/shell/ui/home/dashboard-money-dialogs";

export function DashboardContent() {
  const me = useMe();
  const hydrated = useAppStore((state) => state.hydrated);
  const rows = useAppStore(selectDebtRows);
  const homeMode = useAppStore(selectHomeMode);
  const recentBills = useAppStore(selectHomeRecentBills);
  const rooms = useAppStore(selectHomeRooms);
  const invitations = useAppStore(selectHomeInvitations);
  const showFirstUseCard = useAppStore(selectShowFirstUseCard);
  const moneyRead = useAppStore(selectAggregateMoneyRead);
  const ownPix = useAppStore(selectVaultOwnPix);
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const router = useRouter();
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const offer = useBackupOffer(me ? { id: me.id, handle: me.handle } : null);
  const money = useDashboardMoneyDialogs(ownPix);
  const { nudgeStates, handleNudge } = useDashboardNudge();
  const names = useMemo(() => counterpartyDisplayNames(rows), [rows]);
  const copiedPix = useAppStore((state) => state.copiedPix);
  const forgetCopiedPix = useAppStore((state) => state.forgetCopiedPix);
  const awaitingPix = debtAwaitingPix(rows, copiedPix);
  const copiedCents = useCopiedCents(me?.id, awaitingPix?.copy);
  const awaitingName = awaitingPix && firstNameOf(names.get(awaitingPix.debt.counterpartyId) ?? awaitingPix.debt.counterpartyName);
  const headerActions = useScreenHeaderActions();
  const screenRefresh = useScreenRefresh();
  const openInvitation = useCallback(
    (invitation: HomeInvitationItem) => {
      if (invitation.kind === "dm") {
        if (invitation.inviter) {
          router.push(`/app/conversations/${invitation.inviter.id}`);
        }
        return;
      }
      router.push(`/app/groups/${invitation.groupId}`);
    },
    [router],
  );
  if (!hydrated || !me) {
    return <DashboardSkeleton />;
  }

  const { owes, owed, owesTotal, owedTotal, net } = summarizeHomeBalance(rows);
  const debtor = owed.find((row) => row.counterpartyKind === "user");

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 pb-8 compact:space-y-3">
      <h1 className="sr-only">Início</h1>
      <DashboardHeader screenRefresh={screenRefresh} headerActions={headerActions} />
      <DashboardBalanceSection
        me={me}
        homeMode={homeMode}
        moneyRead={moneyRead}
        net={net}
        owesTotal={owesTotal}
        owedTotal={owedTotal}
        onQuickCharge={money.openQuickCharge}
      />
      {awaitingPix ? (
        <NudgeRow
          icon={
            <UserAvatar
              id={awaitingPix.debt.counterpartyId}
              name={awaitingPix.debt.counterpartyName}
              avatarUrl={awaitingPix.debt.counterpartyAvatarUrl}
              size="sm"
            />
          }
          title={copiedCents === undefined ? `Já pagou ${awaitingName}?` : `Pagou ${formatBRL(copiedCents)} pra ${awaitingName}?`}
          action="Já paguei"
          onAction={() => money.setPixTarget({ debt: awaitingPix.debt, mode: "pay", resume: { cents: copiedCents } })}
          onDismiss={() => forgetCopiedPix(awaitingPix.copy.groupId, awaitingPix.copy.counterpartyId)}
        />
      ) : recentBills.length > 0 && (
        <PromptRow debtorName={debtor && firstNameOf(names.get(debtor.counterpartyId) ?? debtor.counterpartyName)} />
      )}
      {offer?.card}
      <InvitationsCard
        invitations={invitations}
        pendingGroupId={pendingGroupId}
        onAccept={(invitation) => {
          void accept(invitation.groupId);
        }}
        onDecline={(invitation) => {
          void decline(invitation.groupId);
        }}
        onOpen={openInvitation}
      />
      {declineDialog}
      <HomeOpenRoomsCard rooms={rooms} pendingRoomId={pendingRoomId} onOpen={openRoom} />
      <DashboardDebtLists
        showFirstUseCard={showFirstUseCard}
        debts={[...owes, ...owed]}
        names={names}
        onSelect={money.selectDebt}
      />
      {recentBills.length > 0 && <DashboardRecentBills recentBills={recentBills} />}
      <DashboardMoneyDialogs
        me={me}
        names={names}
        money={money}
        nudgeStates={nudgeStates}
        onNudge={handleNudge}
        onChargeConfirmed={offer?.showAfterOrphanWrite}
      />
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { selectInvitations } from "@/groups/application/group-lists";
import { InvitationsCard } from "@/groups/ui/list/invitations-card";
import { HomeOpenRoomsCard } from "@/rooms/ui/list/home-open-rooms-card";
import { useBackupOffer } from "@/keys/ui/backup/use-backup-offer";
import {
  selectHomeMode,
  selectHomeRecentBills,
  selectHomeRooms,
  selectShowFirstUseCard,
} from "@/shell/ui/home/home-selectors";
import { UserAvatar } from "@/people/ui/user-avatar";
import { debtAwaitingPix } from "@/settlements/domain/copied-pix";
import { firstNameOf } from "@/people/domain/display-name";
import { readCopiedCents, useCopiedCents } from "@/settlements/ui/pay/use-copied-cents";
import { formatBRL } from "@/shared/kernel/cents";
import { NudgeRow } from "@/shell/ui/home/nudge-row";
import { PromptRow } from "@/shell/ui/home/prompt-row";
import { DashboardSkeleton } from "@/shared/ui/skeleton";
import { useScreenHeaderActions, useScreenRefresh } from "@/shared/ui/screen-header-actions";
import { selectDebtRows } from "@/groups/domain/debts";
import { useMe } from "@/people/ui/use-me";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { selectAggregateMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { counterpartyDisplayNames, summarizeHomeBalance } from "@/shell/domain/home-balance";
import { useDashboardMoneyDialogs } from "@/shell/ui/home/use-dashboard-money-dialogs";
import { useDashboardNudge } from "@/shell/ui/home/use-dashboard-nudge";
import { DashboardHeader } from "@/shell/ui/home/dashboard-header";
import { useInstallHint } from "@/shell/ui/home/use-install-hint";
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
  const invitations = useAppStore(selectInvitations);
  const showFirstUseCard = useAppStore(selectShowFirstUseCard);
  const moneyRead = useAppStore(selectAggregateMoneyRead);
  const ownPix = useAppStore((state) => state.ownPix);
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const offer = useBackupOffer(me ? { id: me.id, handle: me.handle } : null);
  const money = useDashboardMoneyDialogs(ownPix);
  const { nudgeStates, handleNudge } = useDashboardNudge();
  const names = useMemo(() => counterpartyDisplayNames(rows), [rows]);
  const copiedPix = useAppStore((state) => state.copiedPix);
  const dismissCopiedPix = useAppStore((state) => state.dismissCopiedPix);
  const groups = useAppStore((state) => state.groups);
  const ledgerRead = useAppStore((state) => state.ledgerRead);
  const awaitingPix = debtAwaitingPix(rows, copiedPix, me?.id ?? "", groups, ledgerRead);
  const copiedCents = useCopiedCents(me?.id, awaitingPix?.copy);
  const awaitingName =
    awaitingPix && firstNameOf(names.get(awaitingPix.debt.counterpartyId) ?? awaitingPix.debt.counterpartyName);
  const [openingCopy, setOpeningCopy] = useState(false);
  const headerActions = useScreenHeaderActions();
  const screenRefresh = useScreenRefresh();
  const installHint = useInstallHint({
    accountId: me?.id,
    clear: hydrated && copiedPix.length === 0 && !offer?.card,
    hasBills: recentBills.length > 0,
  });
  if (!hydrated || !me) {
    return <DashboardSkeleton />;
  }

  const { owes, owed, owesTotal, owedTotal, net } = summarizeHomeBalance(rows);
  const debtor = owed.find((row) => row.counterpartyKind === "user");

  const confirmCopied = async ({ debt, copy }: NonNullable<typeof awaitingPix>) => {
    setOpeningCopy(true);
    const cents = await readCopiedCents(me.id, copy);
    setOpeningCopy(false);
    const { billExpenseId } = copy;
    money.setPixTarget({
      debt,
      mode: "pay",
      resume: { cents },
      copied: billExpenseId !== undefined && cents !== undefined ? { ...copy, billExpenseId, cents } : undefined,
    });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 pb-8 compact:space-y-3">
      <h1 className="sr-only">Início</h1>
      <DashboardHeader screenRefresh={screenRefresh} headerActions={headerActions} hint={installHint.showing} />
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
          title={
            copiedCents === undefined
              ? `Já pagou ${awaitingName}?`
              : `Pagou ${formatBRL(copiedCents)} pra ${awaitingName}?`
          }
          action="Já paguei"
          pendingLabel={openingCopy ? "Abrindo…" : undefined}
          onAction={() => void confirmCopied(awaitingPix)}
          onDismiss={() => dismissCopiedPix(awaitingPix.copy)}
        />
      ) : (
        recentBills.length > 0 &&
        !installHint.holdsNotifications && (
          <PromptRow debtorName={debtor && firstNameOf(names.get(debtor.counterpartyId) ?? debtor.counterpartyName)} />
        )
      )}
      {offer?.card}
      <InvitationsCard
        invitations={invitations}
        pendingGroupId={pendingGroupId}
        onAccept={(invitation) => void accept(invitation.groupId)}
        onDecline={(invitation) => void decline(invitation.groupId)}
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

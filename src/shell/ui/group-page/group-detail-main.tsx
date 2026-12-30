"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { KeyringRotationNotice } from "@/keys/ui/keyring-rotation-notice";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { GroupExpensesSection } from "@/expenses/ui/list/group-expenses-section";
import { GroupInviteModal } from "@/groups/ui/invite/group-invite-modal";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { debtRowsForGroup } from "@/groups/domain/debts";
import { groupSizeLabel } from "@/groups/domain/event-names";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import type { GroupSnapshot } from "@/groups/domain/group";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { firstNameOf } from "@/people/domain/display-name";
import { OpenRoomsCard } from "@/rooms/ui/list/group-open-rooms-card";
import { GroupSettlementView } from "@/settlements/ui/balances/group-settlement-view";
import { SwipeTabs } from "@/shared/ui/swipe-tabs";
import { fade, springs } from "@/shared/ui/animations";
import type { GroupDetailScreen } from "@/shell/ui/group-page/use-group-detail";
import { GroupDetailHeader } from "@/shell/ui/group-page/group-detail-header";
import { GroupMembersTab } from "@/shell/ui/group-page/group-members-tab";
import { PromptRow } from "@/shell/ui/home/prompt-row";
import { rotationBlockerMemberName } from "@/shell/domain/group-detail";

const SECTIONS = [
  { value: "saldos", label: "Saldos" },
  { value: "contas", label: "Contas" },
  { value: "membros", label: "Membros" },
];

const mainContentVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { ...springs.reveal, delay: 0.04 } },
};

export function GroupDetailMain({
  groupId,
  screen,
  snapshot,
  groupAvatar,
  isAcceptedMember,
  canInvite,
}: {
  groupId: string;
  screen: GroupDetailScreen;
  snapshot: GroupSnapshot;
  groupAvatar: ReactNode;
  isAcceptedMember: boolean;
  canInvite: boolean;
}) {
  const {
    meId,
    reduced,
    rotationBlocker,
    rotate,
    rotating,
    offer,
    openRooms,
    pendingRoomId,
    openRoom,
    locked,
    tab,
    setTab,
    moneyRead,
    retry,
    retrying,
    paintedExpenseCount,
    showInviteModal,
    setShowInviteModal,
  } = screen;
  const askForAccess = useAskForAccess();
  const members = snapshot.members;
  const blockedMemberName = rotationBlockerMemberName(members, rotationBlocker);
  const hasSharedBills =
    isAcceptedMember && snapshot.expenseCount > 0 && otherAcceptedMembers(members, meId).length > 0;
  const debtor = debtRowsForGroup(snapshot, meId ?? "").find(
    (row) => row.direction === "owed" && row.counterpartyKind === "user",
  );
  const unreadBalances =
    moneyRead === "ready" ? null : (
      <MoneyReadState
        status={retrying && moneyRead === "loading" ? "error" : moneyRead}
        variant="card"
        retrying={retrying}
        onRetry={() => retry(null)}
      />
    );

  const membersTab = <GroupMembersTab groupId={groupId} screen={screen} snapshot={snapshot} canInvite={canInvite} />;

  return (
    <>
      <GroupDetailHeader
        groupId={groupId}
        screen={screen}
        snapshot={snapshot}
        groupAvatar={groupAvatar}
        isAcceptedMember={isAcceptedMember}
      />
      {rotationBlocker && (
        <KeyringRotationNotice
          blocker={rotationBlocker}
          memberName={blockedMemberName}
          retrying={rotating}
          onRetry={rotate}
        />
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

      <motion.div variants={reduced ? fade : mainContentVariants} className="mt-5 flex flex-1 flex-col">
        {locked ? (
          <>
            <LockedGroupNotice onAsk={askForAccess} />
            {membersTab}
          </>
        ) : (
          <SwipeTabs
            aria-label="Seções do grupo"
            className="flex-1"
            value={tab}
            onChange={setTab}
            options={SECTIONS}
            footer={
              moneyRead === "ready" &&
              hasSharedBills && (
                <PromptRow className="mt-6" debtorName={debtor && firstNameOf(debtor.counterpartyName)} />
              )
            }
          >
            {tab === "saldos" && (
              <div className="mt-4">
                <GroupSettlementView groupId={groupId} snapshot={snapshot} meId={meId ?? ""} unread={unreadBalances} />
              </div>
            )}
            {tab === "contas" && (
              <div className="mt-4 space-y-4">
                {moneyRead === "ready" || (moneyRead === "loading" && paintedExpenseCount > 0) ? (
                  <GroupExpensesSection groupId={groupId} members={members} />
                ) : (
                  unreadBalances
                )}
              </div>
            )}
            {tab === "membros" && membersTab}
          </SwipeTabs>
        )}
      </motion.div>

      <GroupInviteModal
        open={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        groupId={groupId}
        groupName={snapshot.group.name}
        groupAvatar={snapshot.overview?.avatar}
        groupSize={groupSizeLabel(snapshot)}
      />
    </>
  );
}

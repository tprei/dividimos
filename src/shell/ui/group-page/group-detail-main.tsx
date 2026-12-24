"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Share2, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import { KeyringRotationNotice } from "@/keys/ui/keyring-rotation-notice";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { GroupExpensesSection } from "@/expenses/ui/list/group-expenses-section";
import { GroupInviteModal } from "@/groups/ui/invite/group-invite-modal";
import { InviteByHandlePanel } from "@/groups/ui/invite/group-invite-panel";
import { GroupMembersSection } from "@/groups/ui/members/group-members-section";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { groupSizeLabel } from "@/groups/domain/event-names";
import { isGroupArchived } from "@/groups/domain/group-policy";
import type { GroupSnapshot } from "@/groups/domain/group";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { OpenRoomsCard } from "@/rooms/ui/list/group-open-rooms-card";
import { NotificationPrompt } from "@/notifications/ui/notification-prompt";
import { GroupSettlementView } from "@/settlements/ui/balances/group-settlement-view";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { fade, springs } from "@/shared/ui/animations";
import type { GroupDetailScreen } from "@/shell/ui/group-page/use-group-detail";
import { GroupDetailHeader } from "@/shell/ui/group-page/group-detail-header";
import { rotationBlockerMemberName } from "@/shell/domain/group-detail";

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
    showInvitePanel,
    setShowInvitePanel,
    showInviteModal,
    setShowInviteModal,
    departedRef,
  } = screen;
  const askForAccess = useAskForAccess();
  const members = snapshot.members;
  const blockedMemberName = rotationBlockerMemberName(members, rotationBlocker);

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
              onRetry={() => retry(null)}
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
              onRetry={() => retry(null)}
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
        groupAvatar={snapshot.overview?.avatar}
        groupSize={groupSizeLabel(snapshot)}
      />
    </>
  );
}

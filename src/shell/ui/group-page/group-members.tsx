"use client";

import { GuestInviteDialog } from "@/expenses/ui/detail/guest-invite-dialog";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupMembersSection } from "@/groups/ui/members/group-members-section";
import { useGuestInvite } from "@/settlements/ui/balances/use-guest-invite";
import { haptics } from "@/shared/device/haptics";

interface GroupMembersProps {
  snapshot: GroupSnapshot;
  meId: string;
  onDepart: () => void;
  onShowBalances: () => void;
}

/** The members list, with the invite each guest opens. */
export function GroupMembers({ snapshot, meId, onDepart, onShowBalances }: GroupMembersProps) {
  const { inviteTarget, invitingGuestId, openInvite, closeInvite } = useGuestInvite();

  return (
    <>
      <GroupMembersSection
        snapshot={snapshot}
        meId={meId}
        onDepart={onDepart}
        onShowBalances={onShowBalances}
        issuingGuestId={invitingGuestId}
        onShareGuest={(guest) => {
          haptics.tap();
          void openInvite(guest.id, guest.expenseId);
        }}
      />
      {inviteTarget && (
        <GuestInviteDialog
          open
          issueOnOpen
          onOpenChange={(open) => {
            if (!open) closeInvite();
          }}
          {...inviteTarget}
          groupId={snapshot.group.id}
        />
      )}
    </>
  );
}

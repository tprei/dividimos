"use client";

import type { ReactNode } from "react";
import { invitationOf } from "@/groups/application/group-lists";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { InviteAnswer } from "@/shared/ui/invite-answer";
import { InviteFace, InviteScreen } from "@/shared/ui/invite-screen";

export interface GroupInviteScreenProps {
  snapshot: GroupSnapshot;
  meId: string;
  pending: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onBack: () => void;
  declineDialog: ReactNode;
}

/** An invite to a group the person has not answered yet, shown in place of the group and of its chat. */
export function GroupInviteScreen({
  snapshot,
  meId,
  pending,
  onAccept,
  onDecline,
  onBack,
  declineDialog,
}: GroupInviteScreenProps) {
  const { title, inviter } = invitationOf(snapshot, meId);
  return (
    <>
      <InviteScreen
        face={
          <InviteFace shape="group">
            <GroupAvatar name={title} groupId={snapshot.group.id} avatar={snapshot.overview?.avatar} size="xl" eager />
          </InviteFace>
        }
        title={title}
        from={
          inviter ? (
            <>
              <bdi>{inviter.name}</bdi> te convidou pro grupo.
            </>
          ) : (
            "Te convidaram pro grupo."
          )
        }
        actions={<InviteAnswer wide pending={pending} onAccept={onAccept} onDecline={onDecline} />}
        onBack={onBack}
      />
      {declineDialog}
    </>
  );
}

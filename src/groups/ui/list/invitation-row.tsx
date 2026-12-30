"use client";

import type { PendingInvitation } from "@/groups/application/group-lists";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { InviteAnswer } from "@/shared/ui/invite-answer";
import { ListRow } from "@/shared/ui/list-row";
import { useAppStore } from "@/store/app-store";

export interface InvitationRowProps {
  invitation: PendingInvitation;
  pending: boolean;
  disabled: boolean;
  onAccept: (invitation: PendingInvitation) => void;
  onDecline: (invitation: PendingInvitation) => void;
  /** The person tapped the invite to read it before answering. */
  onOpen?: () => void;
}

/** One pending invite, the same on Início, in Grupos and in the notifications. */
export function InvitationRow({ invitation, pending, disabled, onAccept, onDecline, onOpen }: InvitationRowProps) {
  const { groupId, kind, title, inviter } = invitation;
  const avatar = useAppStore((state) => state.groups[groupId]?.overview?.avatar);
  const isDm = kind === "dm";
  let subtitle = "Convite pro grupo";
  if (isDm) subtitle = "Quer conversar com você";
  else if (inviter) subtitle = `Convite de ${inviter.name}`;
  const conversation = inviter ? `/app/conversations/${inviter.id}` : "/app/conversations";

  return (
    <div aria-busy={pending || undefined} className="flex flex-wrap items-center justify-end py-1">
      <ListRow
        href={isDm ? conversation : `/app/groups/${groupId}`}
        onClick={onOpen}
        title={title}
        subtitle={subtitle}
        className="w-auto min-w-0 flex-1 basis-64"
        leading={
          isDm ? (
            <UserAvatar id={inviter?.id ?? groupId} name={title} avatarUrl={inviter?.avatarUrl} />
          ) : (
            <GroupAvatar name={title} groupId={groupId} avatar={avatar} />
          )
        }
      />
      <div className="py-1.5 pr-3">
        <InviteAnswer
          invite={isDm ? `conversa com ${title}` : title}
          pending={pending}
          disabled={disabled}
          onAccept={() => onAccept(invitation)}
          onDecline={() => onDecline(invitation)}
        />
      </div>
    </div>
  );
}

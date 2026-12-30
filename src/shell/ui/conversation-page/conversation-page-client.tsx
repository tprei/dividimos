"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { subscribeChat } from "@/conversations/application/live-chat";
import { ChatScreenSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { directCounterparty } from "@/groups/application/direct-group";
import { memberOf } from "@/groups/domain/membership";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { UserAvatar } from "@/people/ui/user-avatar";
import { InviteAnswer } from "@/shared/ui/invite-answer";
import { InviteFace, InviteScreen } from "@/shared/ui/invite-screen";
import { ConversationScreen } from "./conversation-screen";
import { ConversationFailed, ConversationUnavailable } from "./conversation-states";
import { useDirectGroup } from "./use-direct-group";

export function ConversationPageClient({ counterpartyId }: { counterpartyId: string }) {
  const router = useRouter();
  const { me, dm, refusal, retrying, retry } = useDirectGroup(counterpartyId);
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const groupId = dm?.group.id;
  const myStatus = memberOf(dm?.members, me?.id)?.status;

  useEffect(() => {
    if (!groupId) return;
    return subscribeChat(groupId);
  }, [groupId, me?.id, myStatus]);

  if (refusal?.final) return <ConversationUnavailable reason={refusal.message} />;
  if (refusal) return <ConversationFailed message={refusal.message} retrying={retrying} onRetry={retry} />;
  if (!me || !dm) return <ChatScreenSkeleton />;
  const counterparty = directCounterparty(dm, counterpartyId);
  if (!counterparty) return null;

  // Anything but an accepted membership keeps the composer and the payments out of reach.
  if (myStatus === "accepted") return <ConversationScreen me={me} dm={dm} counterparty={counterparty} />;
  const { person } = counterparty;
  if (myStatus !== "invited") return <ConversationUnavailable name={person.name} />;
  return (
    <>
      <InviteScreen
        face={
          <InviteFace>
            <UserAvatar
              id={person.id}
              name={person.name}
              avatarUrl={person.avatarUrl}
              isBot={person.isBot}
              className="size-22 text-3xl"
            />
          </InviteFace>
        }
        title={person.name}
        from={`@${person.handle} quer conversar com você.`}
        actions={
          <InviteAnswer
            wide
            pending={pendingGroupId === dm.group.id}
            onAccept={() => void accept(dm.group.id)}
            onDecline={() => void decline(dm.group.id, () => router.replace("/app/conversations"))}
          />
        }
        onBack={() => router.push("/app/conversations")}
      />
      {declineDialog}
    </>
  );
}

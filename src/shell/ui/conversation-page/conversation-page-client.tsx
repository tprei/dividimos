"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { subscribeChat } from "@/conversations/application/live-chat";
import { ChatScreenSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { acceptInvitation } from "@/groups/application/answer-invitation";
import { directCounterparty } from "@/groups/application/direct-group";
import { memberOf } from "@/groups/domain/membership";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { ConversationInviteScreen } from "./conversation-invite-screen";
import { ConversationScreen } from "./conversation-screen";
import { ConversationRefused, ConversationUnavailable } from "./conversation-states";
import { useDirectGroup } from "./use-direct-group";

export function ConversationPageClient({ counterpartyId }: { counterpartyId: string }) {
  const router = useRouter();
  const { me, dm, errorMessage, retrying, retry } = useDirectGroup(counterpartyId);
  const { decline, declineDialog } = useInvitationActions();
  const groupId = dm?.group.id;
  const myStatus = memberOf(dm?.members, me?.id)?.status;

  useEffect(() => {
    if (!groupId) return;
    return subscribeChat(groupId);
  }, [groupId, me?.id, myStatus]);

  if (errorMessage !== null) return <ConversationRefused message={errorMessage} retrying={retrying} onRetry={retry} />;
  if (!me || !dm) return <ChatScreenSkeleton />;
  const counterparty = directCounterparty(dm, counterpartyId);
  if (!counterparty) return null;

  // Anything but an accepted membership keeps the composer and the payments out of reach.
  if (myStatus === "accepted") return <ConversationScreen me={me} dm={dm} counterparty={counterparty} />;
  if (myStatus !== "invited") return <ConversationUnavailable name={counterparty.person.name} />;
  return (
    <>
      <ConversationInviteScreen
        counterparty={counterparty.person}
        onAccept={async () => {
          await acceptInvitation(dm.group.id);
        }}
        onDecline={async () => {
          await decline(dm.group.id, { onDeclined: () => router.replace("/app/conversations") });
        }}
      />
      {declineDialog}
    </>
  );
}

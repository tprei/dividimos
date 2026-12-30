"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { useEffect, useMemo } from "react";
import { isFinancialEvent } from "@/conversations/domain/timeline";
import { GroupComposer } from "@/conversations/ui/composer/group-composer";
import { ChatThread } from "@/conversations/ui/thread/chat-thread";
import { ChatBalanceStrip } from "@/conversations/ui/thread/chat-balance-strip";
import { ChatHistoryError } from "@/conversations/ui/thread/chat-history-error";
import { ChatScreenSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { useChatHistory } from "@/conversations/ui/thread/use-chat-history";
import { useGroupChatMoney } from "@/conversations/ui/thread/use-group-chat-money";
import { useGroupReadAck } from "@/conversations/ui/thread/use-group-read-ack";
import { GroupInviteScreen } from "@/groups/ui/invite/group-invite-screen";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { DebtPayButton } from "@/settlements/ui/pay/debt-pay-button";
import { haptics } from "@/shared/device/haptics";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { subscribeChat } from "@/conversations/application/live-chat";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { selectGroup, selectMoneyRead } from "@/groups/application/money-read";
import { GroupUnavailable } from "@/groups/ui/group-unavailable";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { RequestError, requestErrorMessage, type RequestErrorCode } from "@/shared/kernel/request-error";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { memberOf } from "@/groups/domain/membership";
import { groupSizeLabel } from "@/groups/domain/event-names";

export interface GroupChatClientProps {
  groupId: string;
}

const NO_MONEY_ROWS: never[] = [];

function GroupChatLoadError({
  code,
  retrying,
  onRetry,
}: {
  code: RequestErrorCode;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="mx-auto w-full max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Conversa" />
      <SyncErrorState message={requestErrorMessage(new RequestError(code))} retrying={retrying} onRetry={onRetry} />
    </div>
  );
}

export function GroupChatClient({ groupId }: GroupChatClientProps) {
  const router = useRouter();
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const me = useAppStore((state) => state.me);
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const snapshot = useAppStore((state) => selectGroup(state, groupId));
  const history = useChatHistory(groupId);
  const { conversation } = history;
  const myStatus = memberOf(snapshot?.members, me?.id)?.status;
  const askForAccess = useAskForAccess();
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(groupId));
  const moneyRead = useAppStore((state) => selectMoneyRead(state, groupId));
  const events = useMemo(() => {
    const all = conversation?.events ?? [];
    return locked ? all.filter((event) => !isFinancialEvent(event)) : all;
  }, [conversation?.events, locked]);

  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
  const historyStatus = conversation?.reconcile.status;
  const { refreshing, refresh } = useRefreshGroups();
  const bootstrapStatus = useAppStore((state) => state.bootstrapStatus);
  const bootstrapErrorCode = useAppStore((state) => state.bootstrapErrorCode);

  const { debtRows, nameOf, personOf } = useGroupChatMoney({ me, snapshot });

  useEffect(() => {
    return subscribeChat(groupId);
  }, [groupId, me?.id, myStatus]);

  const handleRenderedThrough = useGroupReadAck({
    groupId,
    me,
    myStatus,
    snapshot,
    historyStatus,
    readableThroughId,
  });

  if (!me || (!snapshot && bootstrapErrorCode === null && bootstrapStatus !== "ready")) {
    return <ChatScreenSkeleton />;
  }
  if (!snapshot && bootstrapErrorCode !== null) {
    return <GroupChatLoadError code={bootstrapErrorCode} retrying={refreshing} onRetry={() => refresh([groupId])} />;
  }
  if (!snapshot || myStatus === undefined) return <GroupUnavailable />;
  if (myStatus !== "accepted") {
    return (
      <GroupInviteScreen
        snapshot={snapshot}
        meId={me.id}
        pending={pendingGroupId === groupId}
        onBack={() => router.push("/app/groups")}
        onAccept={() => void accept(groupId)}
        onDecline={() => void decline(groupId, () => router.replace("/app/groups"))}
        declineDialog={declineDialog}
      />
    );
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-lg flex-col md:max-w-2xl">
      <ScreenHeader
        back
        title={snapshot.group.name}
        subtitle={groupSizeLabel(snapshot)}
        leading={
          <Link
            href={`/app/groups/${groupId}`}
            aria-label="Ver grupo"
            className="flex size-11 shrink-0 items-center justify-center rounded-group-mark outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-transform motion-safe:active:scale-[0.92]"
          >
            <GroupAvatar
              name={snapshot.group.name}
              groupId={groupId}
              avatar={snapshot.overview?.avatar}
              size="sm"
              eager
            />
          </Link>
        }
        onTitleClick={() => {
          haptics.tap();
          router.push(`/app/groups/${groupId}`);
        }}
        titleClickLabel={`Ver grupo ${snapshot.group.name}`}
      />
      {isGroupArchived(snapshot) && <ArchivedGroupBanner groupId={groupId} kind="group" />}
      {locked ? (
        <LockedGroupNotice onAsk={askForAccess} />
      ) : (
        <ChatBalanceStrip
          owedLabel="A receber"
          action={<DebtPayButton meId={me.id} debts={debtRows} ready={moneyRead === "ready"} />}
          debts={debtRows}
          unread={
            moneyRead === "ready" ? null : (
              <MoneyReadState
                status={moneyRead}
                variant="inline"
                retrying={refreshing}
                onRetry={() => refresh([groupId])}
              />
            )
          }
        />
      )}
      <ChatHistoryError history={history} />
      {(history.errorCode === null || !history.empty) && (
        <div className="flex min-h-0 flex-1 flex-col justify-center">
          <ChatThread
            groupId={groupId}
            meId={me.id}
            messages={conversation?.messages ?? []}
            events={events}
            settlements={locked ? NO_MONEY_ROWS : snapshot.settlements}
            nameOf={nameOf}
            personOf={personOf}
            loading={history.loading}
            hasMore={conversation?.messageCursor !== null || conversation?.eventCursor !== null}
            acknowledgeThroughId={readableThroughId}
            onRenderedThrough={handleRenderedThrough}
            onLoadMore={history.loadOlder}
            pendingRoomId={pendingRoomId}
            onOpenRoom={openRoom}
            moneyHidden={locked}
            onOpenPerson={(id) => router.push(`/app/people/${id}`)}
          />
        </div>
      )}
      <GroupComposer me={me} group={snapshot} debts={debtRows} locked={locked} moneyReady={moneyRead === "ready"} />
    </div>
  );
}

export function GroupChatPage() {
  const params = useParams<{ id: string }>();
  return <GroupChatClient groupId={params.id} />;
}

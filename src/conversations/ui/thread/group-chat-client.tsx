"use client";

import { UsersRound } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { useEffect, useMemo } from "react";
import { ChatInput } from "@/conversations/ui/composer/chat-input";
import { ChatThread, isFinancialEvent } from "@/conversations/ui/thread/chat-thread";
import { GroupRegisterPaymentSheet } from "@/settlements/ui/pay/group-register-payment-sheet";
import { ChatBalanceStrip, ChatStrip } from "@/conversations/ui/thread/chat-balance-strip";
import { GroupPaymentButton } from "@/conversations/ui/thread/group-payment-button";
import { ChatHistoryError } from "@/conversations/ui/thread/chat-history-error";
import { ChatScreenSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { useChatHistory } from "@/conversations/ui/thread/use-chat-history";
import { GroupInvitePrompt } from "@/conversations/ui/thread/group-invite-prompt";
import { useGroupChatMoney } from "@/conversations/ui/thread/use-group-chat-money";
import { useGroupPayment } from "@/conversations/ui/thread/use-group-payment";
import { useGroupReadAck } from "@/conversations/ui/thread/use-group-read-ack";
import { useGroupChatActions } from "@/conversations/ui/thread/use-group-chat-actions";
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
import { departedCounterpartyLabel } from "@/groups/domain/debts";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { memberOf } from "@/groups/domain/membership";
import { groupSizeLabel } from "@/groups/domain/event-names";

export interface GroupChatClientProps {
  groupId: string;
}

const NO_MONEY_ROWS: never[] = [];

function GroupChatLoadError({ code, retrying, onRetry }: {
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
  const { accept, pendingGroupId } = useInvitationActions();
  const me = useAppStore((state) => state.me);
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const snapshot = useAppStore((state) => selectGroup(state, groupId));
  const history = useChatHistory(groupId);
  const { conversation } = history;
  const myStatus = memberOf(snapshot?.members, me?.id)?.status;
  const askForAccess = useAskForAccess();
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(groupId));
  const moneyRead = useAppStore((state) => selectMoneyRead(state, groupId));
  const moneyReady = moneyRead === "ready";
  const events = useMemo(() => {
    const all = conversation?.events ?? [];
    return locked ? all.filter((event) => !isFinancialEvent(event)) : all;
  }, [conversation?.events, locked]);

  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
  const historyStatus = conversation?.reconcile.status;
  const { refreshing, refresh } = useRefreshGroups();
  const bootstrapStatus = useAppStore((state) => state.bootstrapStatus);
  const bootstrapErrorCode = useAppStore((state) => state.bootstrapErrorCode);

  const { netCents, debtRows, nameOf, profileOf, paymentCounterparties } =
    useGroupChatMoney({ me, snapshot });
  const {
    paymentOpen,
    setPaymentOpen,
    paymentStatus,
    paymentError,
    openPayment,
    handleRegisterPayment,
  } = useGroupPayment({ groupId, me });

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
  const { handleSend, handleSendError } = useGroupChatActions(groupId);

  if (!me || (!snapshot && bootstrapErrorCode === null && bootstrapStatus !== "ready")) {
    return <ChatScreenSkeleton />;
  }
  if (!snapshot && bootstrapErrorCode !== null) {
    return <GroupChatLoadError code={bootstrapErrorCode} retrying={refreshing} onRetry={() => refresh([groupId])} />;
  }
  if (!snapshot) return <GroupUnavailable />;
  if (myStatus !== "accepted") {
    return (
      <GroupInvitePrompt
        groupName={snapshot.group.name}
        accepting={pendingGroupId === groupId}
        onAccept={() => {
          void accept(groupId);
        }}
        onBack={() => router.push(`/app/groups/${groupId}`)}
      />
    );
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-lg flex-col md:max-w-2xl">
      <ScreenHeader
        back
        title={snapshot.group.name}
        subtitle={groupSizeLabel(snapshot)}
        action={
          <Link
            href={`/app/groups/${groupId}`}
            aria-label="Ver grupo"
            className="flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <UsersRound className="size-5" />
          </Link>
        }
      />
      {isGroupArchived(snapshot) && <ArchivedGroupBanner groupId={groupId} kind="group" />}
      {locked ? (
        <LockedGroupNotice onAsk={askForAccess} />
      ) : moneyRead !== "ready" ? (
        <ChatStrip>
          <MoneyReadState status={moneyRead} variant="inline" retrying={refreshing} onRetry={() => refresh([groupId])} />
        </ChatStrip>
      ) : (
        <ChatBalanceStrip
          netCents={netCents}
          owedLabel="A receber"
          departedLabel={departedCounterpartyLabel(debtRows)}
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
            expenses={locked ? NO_MONEY_ROWS : snapshot.recentExpenses}
            nameOf={nameOf}
            profileOf={profileOf}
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
      {!locked && moneyReady && paymentOpen && paymentCounterparties.length > 0 && (
        <GroupRegisterPaymentSheet
          currentUser={me}
          counterparties={paymentCounterparties}
          onConfirm={handleRegisterPayment}
          onDismiss={() => {
            if (paymentStatus !== "confirming") setPaymentOpen(false);
          }}
          onLeavePending={() => setPaymentOpen(false)}
          status={paymentStatus}
          errorMessage={paymentError}
        />
      )}
      <ChatInput
        key={groupId}
        groupId={groupId}
        onSend={handleSend}
        onError={handleSendError}
        actions={
          paymentCounterparties.length > 0 && !locked && moneyReady ? (
            <GroupPaymentButton
              disabled={paymentStatus === "confirming"}
              onOpen={openPayment}
            />
          ) : undefined
        }
      />
    </div>
  );
}

export function GroupChatPage() {
  const params = useParams<{ id: string }>();
  return <GroupChatClient groupId={params.id} />;
}

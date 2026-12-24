"use client";

import { Banknote, UsersRound } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Button } from "@/shared/ui/button";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ChatInput } from "@/conversations/ui/composer/chat-input";
import { ChatThread, isFinancialEvent } from "@/conversations/ui/thread/chat-thread";
import {
  GroupRegisterPaymentSheet,
  type GroupPaymentResult,
  type GroupPaymentStatus,
} from "@/settlements/ui/pay/group-register-payment-sheet";
import { ChatBalanceStrip, ChatStrip } from "@/conversations/ui/thread/chat-balance-strip";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { IconButton } from "@/shared/ui/icon-button";
import { haptics } from "@/shared/device/haptics";
import { debtRowsForGroup, departedCounterpartyLabel } from "@/groups/domain/debts";
import { guestOf } from "@/groups/domain/event-names";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { attemptIdFor, attemptScope, beginAttempt, endsAttempt, forgetAttemptId } from "@/ledger/infrastructure/attempt-storage";
import { requestErrorMessage, RequestError } from "@/shared/kernel/request-error";
import { sendMessage } from "@/conversations/application/send-message";
import { markRead } from "@/conversations/application/mark-read";
import { recordSettlement } from "@/settlements/application/save-payment";
import { subscribeChat } from "@/conversations/application/live-chat";
import { loadConversation } from "@/conversations/application/load-conversation";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { selectGroup, selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Person } from "@/people/domain/person";
import { memberOf, acceptedMembers } from "@/groups/domain/membership";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { useRetryableRead } from "@/conversations/ui/thread/use-retryable-read";
import { ChatScreenSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { GroupUnavailable } from "@/groups/ui/group-unavailable";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { catchUpChat } from "@/conversations/application/catch-up-chat";
import { hasLoadedHistory, isHistoryPending } from "@/conversations/domain/chat-history";

export interface GroupChatClientProps {
  groupId: string;
}

const NO_MONEY_ROWS: never[] = [];

export function GroupChatClient({ groupId }: GroupChatClientProps) {
  const router = useRouter();
  const { accept, pendingGroupId } = useInvitationActions();
  const me = useAppStore((state) => state.me);
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const snapshot = useAppStore((state) => selectGroup(state, groupId));
  const conversation = useAppStore((state) => state.conversations[groupId]);
  const conversationRead = useAppStore(
    (state) => state.reads[conversationReadKey(groupId)] ?? IDLE_READ,
  );
  const myStatus = memberOf(snapshot?.members, me?.id)?.status;
  const askForAccess = useAskForAccess();
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(groupId));
  const moneyRead = useAppStore((state) => selectMoneyRead(state, groupId));
  const moneyReady = moneyRead === "ready";
  const events = useMemo(() => {
    const all = conversation?.events ?? [];
    return locked ? all.filter((event) => !isFinancialEvent(event)) : all;
  }, [conversation?.events, locked]);

  const accepted = useMemo(
    () => acceptedMembers(snapshot?.members),
    [snapshot],
  );
  const debtRows = useMemo(
    () => (snapshot && me ? debtRowsForGroup(snapshot, me.id) : []),
    [me, snapshot],
  );
  const netCents = debtRows.reduce(
    (sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents),
    0,
  );
  const profileById = useMemo(() => {
    const profiles = new Map<string, Person>();
    for (const member of snapshot?.members ?? []) profiles.set(member.userId, member.user);
    for (const person of snapshot?.formerMembers ?? []) {
      if (!profiles.has(person.id)) profiles.set(person.id, person);
    }
    return profiles;
  }, [snapshot]);
  const nameOf = useCallback(
    (userId: string) =>
      profileById.get(userId)?.name ??
      (snapshot ? guestOf(snapshot, userId)?.displayName : undefined) ??
      "Alguém",
    [profileById, snapshot],
  );
  const profileOf = useCallback((userId: string) => profileById.get(userId), [profileById]);
  const paymentCounterparties = useMemo(() => {
    const owedByMe = new Map<string, number>();
    const owedToMe = new Map<string, number>();
    for (const row of debtRows) {
      if (row.counterpartyKind !== "user" || row.counterpartyDeparted) continue;
      (row.direction === "owes" ? owedByMe : owedToMe).set(row.counterpartyId, row.amountCents);
    }
    return accepted
      .filter((member) => member.userId !== me?.id)
      .map((member) => ({
        id: member.userId,
        name: member.user.name,
        avatarUrl: member.user.avatarUrl,
        handle: member.user.handle,
        owedByMeCents: owedByMe.get(member.userId) ?? 0,
        owedToMeCents: owedToMe.get(member.userId) ?? 0,
      }));
  }, [accepted, debtRows, me?.id]);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<GroupPaymentStatus>("idle");
  const [paymentError, setPaymentError] = useState<string | undefined>(undefined);
  const [olderPending, setOlderPending] = useState(false);
  const paymentScope = me ? attemptScope(me.id, groupId) : null;

  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
  const historyStatus = conversation?.reconcile.status;
  const historyPending = isHistoryPending(conversation, conversationRead);
  const history = useRetryableRead(conversationRead);
  const historyEmpty = (conversation?.messages.length ?? 0) === 0 && (conversation?.events.length ?? 0) === 0;
  const historyError = hasLoadedHistory(conversation) ? null : history.errorCode;
  const { refreshing, refresh } = useRefreshGroups();
  const bootstrapStatus = useAppStore((state) => state.bootstrapStatus);
  const bootstrapErrorCode = useAppStore((state) => state.bootstrapErrorCode);
  const renderedBoundaryKey = `${me?.id ?? ""}:${groupId}`;
  const [renderedBoundary, setRenderedBoundary] = useState<{
    key: string;
    id: string | null;
  }>({ key: renderedBoundaryKey, id: null });
  const renderedThroughId =
    renderedBoundary.key === renderedBoundaryKey ? renderedBoundary.id : null;
  const lastAcknowledgedRef = useRef<string | null>(null);
  const handleRenderedThrough = useCallback(
    (messageId: string | null) => {
      setRenderedBoundary({ key: renderedBoundaryKey, id: messageId });
    },
    [renderedBoundaryKey],
  );
  const handleRegisterPayment = useCallback(
    async (result: GroupPaymentResult) => {
      if (!me || paymentScope === null) return;
      const fromId = result.payerIsSelf ? me.id : result.counterpartyId;
      const toUserId = result.payerIsSelf ? result.counterpartyId : me.id;
      // The amount stays out: the sheet lowers it when a lost payment shows up in the debt, and that retry must not become a second payment.
      const operationId = attemptIdFor("group-payment", paymentScope, `${fromId}|${toUserId}`);
      setPaymentStatus("confirming");
      setPaymentError(undefined);
      try {
        await recordSettlement({
          operationId,
          groupId,
          from: { kind: "user", id: fromId },
          toUserId,
          amountCents: result.amountCents,
          allowOverpay: result.allowOverpay,
        });
        forgetAttemptId("group-payment", paymentScope, operationId);
        setPaymentOpen(false);
        setPaymentStatus("idle");
        haptics.success();
        toast.success("Pagamento registrado");
      } catch (error) {
        if (endsAttempt(error)) forgetAttemptId("group-payment", paymentScope, operationId);
        setPaymentStatus("error");
        setPaymentError(requestErrorMessage(error));
      }
    },
    [groupId, me, paymentScope, setPaymentStatus, setPaymentError, setPaymentOpen],
  );

  useEffect(() => {
    return subscribeChat(groupId);
  }, [groupId, me?.id, myStatus]);


  useEffect(() => {
    if (!snapshot || !me || myStatus !== "accepted" || snapshot.unreadCount === 0) return;
    if (historyStatus !== "ready" || !readableThroughId || renderedThroughId !== readableThroughId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (lastAcknowledgedRef.current === readableThroughId) return;
    lastAcknowledgedRef.current = readableThroughId;
    markRead(groupId, readableThroughId).catch(() => {
      lastAcknowledgedRef.current = null;
    });
  }, [
    groupId,
    historyStatus,
    me,
    myStatus,
    readableThroughId,
    renderedThroughId,
    snapshot,
  ]);

  const handleLoadMore = useCallback(() => {
    const conv = useAppStore.getState().conversations[groupId];
    if (conv === undefined) return;
    // Each stream is paged by its own strict (created_at, id) boundary.
    if (conv.messageCursor === null && conv.eventCursor === null) return;
    setOlderPending(true);
    loadConversation(groupId, {
      messageBefore: conv.messageCursor,
      eventBefore: conv.eventCursor,
    })
      .catch((error) => toast.error(requestErrorMessage(error)))
      .finally(() => setOlderPending(false));
  }, [groupId]);

  const handleSend = useCallback(
    async (content: string, clientId: string) => {
      await sendMessage(groupId, content, clientId);
    },
    [groupId],
  );
  const handleSendError = useCallback((error: unknown) => {
    toast.error(requestErrorMessage(error));
  }, []);
  if (!me || (!snapshot && bootstrapErrorCode === null && bootstrapStatus !== "ready")) {
    return <ChatScreenSkeleton />;
  }
  if (!snapshot && bootstrapErrorCode !== null) {
    return (
      <div className="mx-auto w-full max-w-lg md:max-w-2xl">
        <ScreenHeader back title="Conversa" />
        <SyncErrorState
          message={requestErrorMessage(new RequestError(bootstrapErrorCode))}
          retrying={refreshing}
          onRetry={() => refresh([groupId])}
        />
      </div>
    );
  }
  if (!snapshot) return <GroupUnavailable />;
  if (myStatus !== "accepted") {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader back title={snapshot.group.name} />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-sm text-muted-foreground">
            Aceite o convite do grupo para participar da conversa.
          </p>
          <div className="flex flex-col gap-2 w-full max-w-xs">
            <Button
              className="rounded-lg"
              pending={pendingGroupId === groupId}
              pendingLabel="Aceitando…"
              onClick={() => {
                void accept(groupId);
              }}
            >
              Aceitar convite
            </Button>
            <Button
              variant="ghost"
              className="rounded-lg"
              onClick={() => router.push(`/app/groups/${groupId}`)}
            >
              Voltar ao grupo
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-lg flex-col md:max-w-2xl">
      <ScreenHeader
        back
        title={snapshot.group.name}
        subtitle={`${accepted.length} membros`}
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
      {historyError !== null && (
        <div className={historyEmpty ? "min-h-0 flex-1 overflow-y-auto" : "shrink-0"}>
          <SyncErrorState
            message={requestErrorMessage(new RequestError(historyError))}
            retrying={history.retrying}
            onRetry={() => {
              history.beginRetry();
              catchUpChat(groupId);
            }}
          />
        </div>
      )}
      {(historyError === null || !historyEmpty) && (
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
            loading={historyPending || olderPending}
            hasMore={conversation?.messageCursor !== null || conversation?.eventCursor !== null}
            acknowledgeThroughId={readableThroughId}
            onRenderedThrough={handleRenderedThrough}
            onLoadMore={handleLoadMore}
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
            <IconButton
              aria-label="Registrar pagamento"
              title="Registrar pagamento"
              aria-haspopup="dialog"
              className="rounded-full text-success-text hover:text-success-text"
              disabled={paymentStatus === "confirming"}
              onClick={() => {
                if (paymentStatus === "confirming") return;
                if (paymentScope !== null) beginAttempt("group-payment", paymentScope);
                setPaymentStatus("idle");
                setPaymentError(undefined);
                setPaymentOpen(true);
              }}
            >
              <Banknote className="size-5" />
            </IconButton>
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

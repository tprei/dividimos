"use client";

import { Banknote, Loader2, UsersRound } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useInvitationActions } from "@/hooks/use-invitation-actions";
import { useOpenGroupRoom } from "@/hooks/use-open-group-room";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatThread, isFinancialEvent } from "@/components/chat/chat-thread";
import {
  GroupRegisterPaymentSheet,
  type GroupPaymentResult,
  type GroupPaymentStatus,
} from "@/components/chat/group-register-payment-sheet";
import { ChatBalanceStrip, ChatStrip } from "@/components/chat/chat-balance-strip";
import { GroupKeyringActions } from "@/components/keys/group-keyring-actions";
import { LockedGroupNotice } from "@/components/keys/locked-group-notice";
import { MoneyReadState } from "@/components/shared/money-read-state";
import { ScreenHeader } from "@/components/shared/screen-header";
import { IconButton } from "@/components/ui/icon-button";
import { haptics } from "@/hooks/use-haptics";
import { debtRowsForGroup, departedCounterpartyLabel } from "@/lib/ledger/debt-rows";
import { guestOf } from "@/lib/ledger/group-names";
import { isGroupArchived } from "@/lib/group-lifecycle";
import { attemptIdFor, attemptScope, endsAttempt, forgetAttemptId, releaseAttemptId } from "@/lib/sync/attempt-ids";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { markRead, recordSettlement, sendMessage } from "@/lib/sync/mutations";
import { subscribeChat } from "@/lib/sync/realtime";
import { loadConversation, refreshGroup } from "@/lib/sync/refresh";
import { ArchivedGroupBanner } from "@/components/shared/archived-group-banner";
import { selectGroup, selectMoneyRead } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { UserProfile } from "@/types/ledger";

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
  const myStatus = snapshot?.members.find((member) => member.userId === me?.id)?.status;
  const locked = useKeyStore((state) => state.lockedGroupIds.includes(groupId));
  const moneyRead = useAppStore((state) => selectMoneyRead(state, groupId));
  const moneyReady = moneyRead === "ready";
  const events = useMemo(() => {
    const all = conversation?.events ?? [];
    return locked ? all.filter((event) => !isFinancialEvent(event)) : all;
  }, [conversation?.events, locked]);

  const accepted = useMemo(
    () => snapshot?.members.filter((member) => member.status === "accepted") ?? [],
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
    const profiles = new Map<string, UserProfile>();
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
  const paymentScope = me ? attemptScope(me.id, groupId) : null;
  useEffect(() => {
    if (paymentScope === null) return;
    return () => releaseAttemptId("group-payment", paymentScope);
  }, [paymentScope]);

  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
  const historyStatus = conversation?.reconcile.status;
  // Background reconciles keep the rows on screen; only the first load counts as history loading.
  const historyLoading = historyStatus === "idle" || (historyStatus === "loading" && conversation?.messages.length === 0);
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
        setPaymentError(ledgerErrorMessage(error));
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
    loadConversation(groupId, {
      messageBefore: conv.messageCursor,
      eventBefore: conv.eventCursor,
    }).catch((error) => toast.error(ledgerErrorMessage(error)));
  }, [groupId]);

  const handleSend = useCallback(
    async (content: string, clientId: string) => {
      await sendMessage(groupId, content, clientId);
    },
    [groupId],
  );
  const handleSendError = useCallback((error: unknown) => {
    toast.error(ledgerErrorMessage(error));
  }, []);
  const handleRetryMoney = useCallback(() => {
    refreshGroup(groupId).catch((error: unknown) => toast.error(ledgerErrorMessage(error)));
  }, [groupId]);
  if (!me || !snapshot) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-3 border-b border-border/50 px-3 py-2.5">
          <div className="h-8 w-8 animate-pulse rounded-full bg-muted" />
          <div className="flex-1 space-y-1">
            <div className="h-4 w-24 animate-pulse rounded bg-muted" />
            <div className="h-3 w-16 animate-pulse rounded bg-muted" />
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </div>
    );
  }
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
              disabled={pendingGroupId === groupId}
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
        <LockedGroupNotice variant="full" />
      ) : moneyRead !== "ready" ? (
        <ChatStrip>
          <MoneyReadState status={moneyRead} variant="inline" onRetry={handleRetryMoney} />
        </ChatStrip>
      ) : (
        <ChatBalanceStrip
          netCents={netCents}
          owedLabel="A receber"
          departedLabel={departedCounterpartyLabel(debtRows)}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col justify-center">
        <GroupKeyringActions groupId={groupId} variant="chat" />
        <ChatThread
          groupId={groupId}
          meId={me.id}
          messages={conversation?.messages ?? []}
          events={events}
          settlements={locked ? NO_MONEY_ROWS : snapshot.settlements}
          expenses={locked ? NO_MONEY_ROWS : snapshot.recentExpenses}
          nameOf={nameOf}
          profileOf={profileOf}
          loading={historyLoading}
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
                // Reopening starts a new payment unless storage still has one the ledger has not shown.
                if (paymentScope !== null) releaseAttemptId("group-payment", paymentScope);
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

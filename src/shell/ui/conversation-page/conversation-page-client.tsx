"use client";

import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ChatAiInput, type DraftConfirmOutcome, type SendOutcome } from "@/conversations/ui/composer/chat-ai-input";
import { ChatInput } from "@/conversations/ui/composer/chat-input";
import { ChatThread, isFinancialEvent } from "@/conversations/ui/thread/chat-thread";
import { ConversationPayButton } from "@/settlements/ui/pay/conversation-pay-button";
import { ConversationQuickActions } from "@/conversations/ui/quick-actions/conversation-quick-actions";
import { QuickChargeSheet } from "@/conversations/ui/quick-actions/quick-charge-sheet";
import { QuickSplitSheet, type QuickSplitForm, type QuickSplitResult } from "@/conversations/ui/quick-actions/quick-split-sheet";
import type { ChatExpenseResult } from "@/expenses/server/parse-typed-expense";
import { PersonProfile } from "@/shell/ui/person-page/person-profile";
import { personHeroLayoutId } from "@/shell/ui/person-page/person-profile-view";
import { ChatBalanceStrip, ChatStrip } from "@/conversations/ui/thread/chat-balance-strip";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { UserAvatar } from "@/people/ui/user-avatar";
import { PullReveal, PullScale } from "@/shared/ui/pull-reveal";
import { ViewLayer, viewLayerVariants } from "@/shared/ui/view-layer";
import { firstNameOf } from "@/people/domain/display-name";
import { isGroupArchived } from "@/groups/domain/group-policy";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { ArchivedGroupBanner } from "@/groups/ui/archived-group-banner";
import { ClosedConversationNotice } from "@/conversations/ui/thread/closed-conversation-notice";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { haptics } from "@/shared/device/haptics";
import { useOpenGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { useInfoView } from "@/shared/ui/use-info-view";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import { fade, springs } from "@/shared/ui/animations";
import { debtRowsForGroup } from "@/groups/domain/debts";
import { beginAttempt } from "@/ledger/infrastructure/attempt-storage";
import { LedgerError, ledgerErrorMessage, type LedgerErrorCode } from "@/shared/kernel/request-error";
import { getAuthGeneration } from "@/shared/backend/session";
import { sendMessage } from "@/conversations/application/send-message";
import { markRead } from "@/conversations/application/mark-read";
import { createExpense } from "@/expenses/application/save-expense";
import { dmErrorMessage, getOrCreateDm } from "@/groups/application/start-direct-message";
import { acceptInvitation } from "@/groups/application/answer-invitation";
import { reconcileChat } from "@/conversations/application/catch-up-chat";
import { subscribeChat } from "@/conversations/application/live-chat";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { refreshGroup } from "@/groups/application/refresh-group";
import { loadConversation } from "@/conversations/application/load-conversation";
import { findDmGroup, selectDmMembership, type DmMembershipView } from "@/groups/application/direct-group";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey, groupReadKey } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me, UserProfile } from "@/people/domain/person";
import {
  dmExpenseHeader,
  dmExpensePayload,
  resolveDraftActors,
  resolveDraftExpense,
  wizardUrl,
} from "@/conversations/domain/quick-expense";
import { ConversationInviteScreen } from "./conversation-invite-screen";
import {
  chargeAttempts,
  clearSettledDmAttempt,
  confirmDmAttempt,
  dmAttemptScope,
  dmCreateStatus,
  dmPendingView,
  draftAttempts,
  splitAttempts,
  useDmAttempt,
  type DmBuild,
} from "@/conversations/application/quick-expense-attempts";
import { ChatScreenSkeleton, ChatThreadSkeleton } from "@/conversations/ui/thread/chat-thread-skeleton";
import { useRefreshGroups } from "@/groups/ui/use-refresh-groups";
import { useRetryableRead } from "@/conversations/ui/thread/use-retryable-read";
import { Button } from "@/shared/ui/button";
import { hasLoadedHistory, isHistoryPending } from "@/conversations/domain/chat-history";
interface ConversationPageClientProps {
  counterpartyId: string;
}

const NO_MONEY_ROWS: never[] = [];

const CHAT_HINT = { idle: "Puxe para ver o perfil", armed: "Solte para ver o perfil" };
const PROFILE_HINT = { idle: "Puxe para voltar", armed: "Solte para voltar" };

function shownMembershipError(
  view: DmMembershipView,
  retryingFrom: LedgerErrorCode | null,
): LedgerErrorCode | null {
  if (view.status === "error") return view.code;
  return view.status === "loading" ? retryingFrom : null;
}

function resolveQuickSplitActors(
  result: QuickSplitResult,
  me: Me,
  counterparty: UserProfile,
): {
  kind: "resolved";
  myShare: number;
  otherShare: number;
  payerIndex: 0 | 1;
} | { kind: "error"; message: string } {
  if (result.payerId !== me.id && result.payerId !== counterparty.id) {
    return { kind: "error", message: "Não consegui identificar quem pagou." };
  }
  if (result.shares.length !== 2) {
    return { kind: "error", message: "Não consegui resolver as partes da conta." };
  }
  const seen = new Set<string>();
  for (const share of result.shares) {
    if (share.userId !== me.id && share.userId !== counterparty.id) {
      return { kind: "error", message: "A divisão tem uma pessoa que não está na conversa." };
    }
    if (seen.has(share.userId)) {
      return { kind: "error", message: "A mesma pessoa apareceu mais de uma vez." };
    }
    seen.add(share.userId);
  }
  const myShare = result.shares.find((share) => share.userId === me.id)?.shareAmountCents;
  const otherShare = result.shares.find(
    (share) => share.userId === counterparty.id,
  )?.shareAmountCents;
  if (myShare === undefined || otherShare === undefined) {
    return { kind: "error", message: "A divisão precisa incluir as duas pessoas da conversa." };
  }
  if (myShare + otherShare !== result.amountCents) {
    return { kind: "error", message: "As partes não fecham com o valor total." };
  }
  return {
    kind: "resolved",
    myShare,
    otherShare,
    payerIndex: result.payerId === me.id ? 0 : 1,
  };
}

function buildChargeSend(
  groupId: string,
  result: ChatExpenseResult,
  me: Me,
  counterparty: UserProfile,
): DmBuild {
  const actorResult = resolveDraftActors({ ...result, splitType: "equal" }, me, counterparty);
  if (actorResult.kind === "error") return { error: actorResult.message };
  const payerIsSelf = actorResult.actors.payerId === me.id;
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(result.title || "Cobrança", result.amountCents, null),
      payload: dmExpensePayload(
        me,
        counterparty.id,
        payerIsSelf ? [0, result.amountCents] : [result.amountCents, 0],
        payerIsSelf ? 0 : 1,
        result.amountCents,
      ),
    },
  };
}

function buildSplitSend(
  groupId: string,
  result: QuickSplitResult,
  me: Me,
  counterparty: UserProfile,
): DmBuild {
  const actorResult = resolveQuickSplitActors(result, me, counterparty);
  if (actorResult.kind === "error") return { error: actorResult.message };
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(result.title, result.amountCents, null),
      payload: dmExpensePayload(
        me,
        counterparty.id,
        [actorResult.myShare, actorResult.otherShare],
        actorResult.payerIndex,
        result.amountCents,
      ),
    },
  };
}

function buildDraftSend(
  groupId: string,
  result: ChatExpenseResult,
  me: Me,
  counterparty: UserProfile,
): DmBuild {
  const resolution = resolveDraftExpense(groupId, me, counterparty, result);
  if (resolution.kind === "wizard") return { redirect: resolution.url };
  if (resolution.kind === "error") return { error: resolution.message };
  return { sent: { groupId, header: resolution.header, payload: resolution.payload } };
}

export function ConversationPageClient({ counterpartyId }: ConversationPageClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedGroupId = searchParams.get("groupId");
  const me = useAppStore((s) => s.me);
  // The list links the declined copy with ?groupId=; honor it only when it
  // names this pair with the viewer accepted.
  const dm = useAppStore((s) => {
    if (!me) return null;
    const candidate = requestedGroupId === null ? undefined : s.groups[requestedGroupId];
    if (
      candidate !== undefined &&
      candidate.group.kind === "dm" &&
      (candidate.group.dmUserA === me.id || candidate.group.dmUserB === me.id) &&
      (candidate.group.dmUserA === counterpartyId || candidate.group.dmUserB === counterpartyId) &&
      candidate.members.some((member) => member.userId === me.id && member.status === "accepted")
    ) {
      return candidate;
    }
    return findDmGroup(s, me.id, counterpartyId);
  });
  const conversation = useAppStore((s) => (dm ? s.conversations[dm.group.id] : undefined));
  const { decline, declineDialog } = useInvitationActions();
  const { pendingRoomId, openRoom } = useOpenGroupRoom(me?.id ?? null);
  const [resolveError, setResolveError] = useState<{
    accountKey: string;
    message: string;
  } | null>(null);
  const [resolveRetrying, setResolveRetrying] = useState(false);
  const [olderPending, setOlderPending] = useState(false);
  const [membershipRetryCode, setMembershipRetryCode] = useState<LedgerErrorCode | null>(null);

  const [chargeSheetOpen, setChargeSheetOpen] = useState(false);
  const [chargeAnchor, setChargeAnchor] = useState<HTMLElement | null>(null);
  const [splitSheetOpen, setSplitSheetOpen] = useState(false);
  const { keyboardOpen } = useAppViewport();
  const reduced = useReducedMotion() ?? false;
  const screenRef = useRef<HTMLDivElement | null>(null);
  const avatarButtonRef = useRef<HTMLButtonElement | null>(null);
  const { view, openProfile, closeProfile } = useInfoView({
    historyKey: "personProfile",
    screenRef,
    mainFocusRef: avatarButtonRef,
    profileFocusSelector: '[data-slot="person-hero"] [aria-label="Voltar"]',
  });
  const gestureEnabled = !keyboardOpen && !chargeSheetOpen && !splitSheetOpen;
  // The store's boundary is what the server can prove is contiguous; the
  // thread confirms it actually rendered that far before we acknowledge it.
  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
  const historyStatus = conversation?.reconcile.status;
  const renderedBoundaryKey = `${me?.id ?? ""}:${dm?.group.id ?? ""}`;
  const [renderedBoundary, setRenderedBoundary] = useState<{
    key: string;
    id: string | null;
  }>({ key: renderedBoundaryKey, id: null });
  const renderedThroughId =
    renderedBoundary.key === renderedBoundaryKey ? renderedBoundary.id : null;
  const handleRenderedThrough = useCallback(
    (messageId: string | null) => {
      setRenderedBoundary({ key: renderedBoundaryKey, id: messageId });
    },
    [renderedBoundaryKey],
  );
  const lastAcknowledgedRef = useRef<string | null>(null);
  const conversationRead = useAppStore((s) =>
    dm ? (s.reads[conversationReadKey(dm.group.id)] ?? IDLE_READ) : IDLE_READ,
  );
  const history = useRetryableRead(conversationRead);
  const historyError = hasLoadedHistory(conversation) ? null : history.errorCode;
  const historyEmpty = (conversation?.messages.length ?? 0) === 0 && (conversation?.events.length ?? 0) === 0;
  const historyPending = isHistoryPending(conversation, conversationRead);

  const requestedKeyRef = useRef<string | null>(null);
  const groupId = dm?.group.id ?? null;
  const dmScope = me && groupId ? dmAttemptScope(me.id, groupId) : null;
  const chargeEntry = useDmAttempt(chargeAttempts, dmScope);
  const splitEntry = useDmAttempt(splitAttempts, dmScope);
  const draftEntry = useDmAttempt(draftAttempts, dmScope);
  const chargeStatus = dmCreateStatus(chargeEntry);
  const splitStatus = dmCreateStatus(splitEntry);
  const chargeError = chargeEntry?.state === "refused" ? chargeEntry.message : undefined;
  const splitError = splitEntry?.state === "refused" ? splitEntry.message : undefined;
  const chargeSaved = chargeEntry?.state === "saved";
  const splitSaved = splitEntry?.state === "saved";
  const sending = chargeStatus === "confirming" || splitStatus === "confirming";
  const showProfile = useCallback(() => {
    if (sending) return;
    setChargeSheetOpen(false);
    setSplitSheetOpen(false);
    openProfile();
  }, [sending, openProfile]);
  const askForAccess = useAskForAccess();
  const lockedGroupIds = useKeyStore((state) => state.lockedGroupIds);
  const locked = groupId !== null && lockedGroupIds.includes(groupId);
  const moneyRead = useAppStore((s) => (groupId === null ? "loading" : selectMoneyRead(s, groupId)));
  const events = useMemo(() => {
    const all = conversation?.events ?? [];
    return locked ? all.filter((event) => !isFinancialEvent(event)) : all;
  }, [conversation, locked]);
  const accountKey = me === null ? null : `${me.id}:${counterpartyId}`;
  const activeResolveError =
    !dm && resolveError?.accountKey === accountKey ? resolveError.message : null;
  const resolving = accountKey !== null && !dm && activeResolveError === null;
  const counterpartyMember = dm?.members.find((m) => m.userId === counterpartyId);
  const formerCounterparty = dm?.formerMembers.find((person) => person.id === counterpartyId);
  const counterparty: UserProfile | null =
    counterpartyMember?.user ?? dm?.dmCounterparty ?? formerCounterparty ?? null;
  const counterpartyDeparted = counterparty !== null && !counterpartyMember;
  // Subscribe to stable references only: deriving the view inside the store
  // selector would return a fresh object every render and loop forever.
  const groupRead = useAppStore((s) =>
    dm ? (s.reads[groupReadKey(dm.group.id)] ?? IDLE_READ) : IDLE_READ,
  );
  const membership: DmMembershipView = useMemo(
    () =>
      me
        ? selectDmMembership(dm ?? undefined, me.id, groupRead)
        : { status: "loading" },
    [dm, me, groupRead],
  );
  const membershipError = shownMembershipError(membership, membershipRetryCode);
  const membershipRetrying = membership.status === "loading" && membershipRetryCode !== null;
  const isCounterpartyPending = counterpartyMember?.status === "invited";
  const declined = dm?.dmState === "declined";

  const debtRows = useMemo(
    () => (dm && me ? debtRowsForGroup(dm, me.id) : []),
    [dm, me],
  );
  const netCents = debtRows.reduce(
    (sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents),
    0,
  );

  const profileById = useMemo(() => {
    const profiles = new Map<string, UserProfile>();
    for (const member of dm?.members ?? []) profiles.set(member.userId, member.user);
    for (const person of dm?.formerMembers ?? []) {
      if (!profiles.has(person.id)) profiles.set(person.id, person);
    }
    if (dm?.dmCounterparty && !profiles.has(dm.dmCounterparty.id)) {
      profiles.set(dm.dmCounterparty.id, dm.dmCounterparty);
    }
    return profiles;
  }, [dm]);
  const nameOf = useCallback(
    (userId: string) => profileById.get(userId)?.name ?? "Alguém",
    [profileById],
  );
  const profileOf = useCallback((userId: string) => profileById.get(userId), [profileById]);

  const requestDm = useCallback(
    (key: string) => {
      requestedKeyRef.current = key;
      const authGeneration = getAuthGeneration();
      return getOrCreateDm(counterpartyId).then(
        () => {
          setResolveError((current) => (current?.accountKey === key ? null : current));
        },
        (error: unknown) => {
          if (
            getAuthGeneration() !== authGeneration ||
            requestedKeyRef.current !== key
          ) {
            return;
          }
          requestedKeyRef.current = null;
          setResolveError({
            accountKey: key,
            message: dmErrorMessage(error),
          });
        },
      );
    },
    [counterpartyId],
  );

  useEffect(() => {
    if (accountKey === null) {
      requestedKeyRef.current = null;
      return;
    }
    if (dm) {
      requestedKeyRef.current = accountKey;
      return;
    }
    if (resolveError?.accountKey === accountKey) return;
    if (requestedKeyRef.current === accountKey) return;
    void requestDm(accountKey);
  }, [accountKey, dm, requestDm, resolveError]);

  useEffect(() => {
    if (!chargeSaved) return;
    const timer = window.setTimeout(() => {
      clearSettledDmAttempt(chargeAttempts, dmScope);
      setChargeSheetOpen(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [chargeSaved, dmScope]);

  useEffect(() => {
    if (!splitSaved) return;
    const timer = window.setTimeout(() => {
      clearSettledDmAttempt(splitAttempts, dmScope);
      setSplitSheetOpen(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [splitSaved, dmScope]);

  useEffect(() => {
    if (!groupId) return;
    return subscribeChat(groupId);
  }, [groupId, me?.id, membership.status]);

  useEffect(() => {
    if (!groupId || !declined || membership.status !== "accepted") return;
    void refreshGroup(groupId).catch(() => {});
    void loadConversation(groupId).catch(() => {});
  }, [declined, groupId, membership.status]);

  const beginHistoryRetry = history.beginRetry;
  const handleRetryHistory = useCallback(() => {
    if (groupId === null) return;
    beginHistoryRetry();
    reconcileChat(groupId);
  }, [groupId, beginHistoryRetry]);

  useEffect(() => {
    if (!groupId || !dm || dm.unreadCount === 0) return;
    // Acknowledge no farther than the contiguous prefix the thread has
    // actually rendered: a boundary beyond it would mark unseen messages read.
    const boundary = renderedThroughId;
    if (historyStatus !== "ready" || boundary === null || boundary !== readableThroughId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (lastAcknowledgedRef.current === boundary) return;
    lastAcknowledgedRef.current = boundary;
    markRead(groupId, boundary).catch(() => {
      lastAcknowledgedRef.current = null;
    });
  }, [dm, groupId, historyStatus, readableThroughId, renderedThroughId]);

  const handleRetryResolve = useCallback(() => {
    if (accountKey === null) return;
    setResolveRetrying(true);
    void requestDm(accountKey).finally(() => setResolveRetrying(false));
  }, [accountKey, requestDm]);
  const handleRetryMembership = useCallback(() => {
    if (!groupId || membership.status !== "error") return;
    setMembershipRetryCode(membership.code);
    void refreshGroup(groupId)
      .catch(() => {})
      .finally(() => setMembershipRetryCode(null));
  }, [groupId, membership]);
  const { refreshing: moneyRetrying, refresh: retryMoney } = useRefreshGroups();

  const handleLoadMore = useCallback(() => {
    if (!groupId) return;
    const conv = useAppStore.getState().conversations[groupId];
    if (conv === undefined) return;
    if (conv.messageCursor === null && conv.eventCursor === null) return;
    setOlderPending(true);
    loadConversation(groupId, {
      messageBefore: conv.messageCursor,
      eventBefore: conv.eventCursor,
    })
      .catch((error) => toast.error(ledgerErrorMessage(error)))
      .finally(() => setOlderPending(false));
  }, [groupId]);

  const handleSend = useCallback(
    async (content: string, clientId: string): Promise<SendOutcome> => {
      // A missing group is a real failure, not a silent no-op that would let
      // the input discard what the user typed.
      if (!groupId) {
        return { ok: false, message: "Conversa indisponível." };
      }
      try {
        await sendMessage(groupId, content, clientId);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: ledgerErrorMessage(error) };
      }
    },
    [groupId],
  );

  const handleSendPlain = useCallback(
    async (content: string, clientId: string) => {
      if (!groupId) throw new LedgerError("unknown");
      await sendMessage(groupId, content, clientId);
    },
    [groupId],
  );
  const handleSendPlainError = useCallback((error: unknown) => {
    toast.error(ledgerErrorMessage(error));
  }, []);

  const handleAccept = useCallback(async () => {
    if (!groupId) throw new LedgerError("unknown");
    await acceptInvitation(groupId);
  }, [groupId]);

  const handleDecline = useCallback(async () => {
    if (!groupId) throw new LedgerError("unknown");
    await decline(groupId, { onDeclined: () => router.replace("/app/conversations") });
  }, [decline, groupId, router]);

  const handleQuickChargeConfirm = useCallback(
    async (result: ChatExpenseResult): Promise<void> => {
      if (!groupId || !me || !counterparty) return;
      const outcome = await confirmDmAttempt({
        store: chargeAttempts,
        kind: "dm-charge",
        scope: dmAttemptScope(me.id, groupId),
        view: result,
        build: () => buildChargeSend(groupId, result, me, counterparty),
        send: createExpense,
      });
      if (outcome.kind === "saved") haptics.success();
    },
    [groupId, me, counterparty],
  );

  const handleQuickSplitConfirm = useCallback(
    async (result: QuickSplitResult, form: QuickSplitForm): Promise<void> => {
      if (!groupId || !me || !counterparty) return;
      const outcome = await confirmDmAttempt({
        store: splitAttempts,
        kind: "dm-split",
        scope: dmAttemptScope(me.id, groupId),
        view: form,
        build: () => buildSplitSend(groupId, result, me, counterparty),
        send: createExpense,
      });
      if (outcome.kind === "saved") haptics.success();
    },
    [groupId, me, counterparty],
  );

  const handleEditDraft = useCallback(
    (result: ChatExpenseResult) => {
      if (!groupId || !me || !counterparty) return;
      const actorResult = resolveDraftActors(result, me, counterparty);
      if (actorResult.kind === "error") {
        toast.error(actorResult.message);
        return;
      }
      router.push(wizardUrl(groupId, result, actorResult.actors));
    },
    [groupId, me, counterparty, router],
  );

  const handleConfirmDraft = useCallback(
    async (result: ChatExpenseResult): Promise<DraftConfirmOutcome> => {
      if (!groupId || !me || !counterparty) return { error: "Conversa não disponível." };
      const outcome = await confirmDmAttempt({
        store: draftAttempts,
        kind: "dm-draft",
        scope: dmAttemptScope(me.id, groupId),
        view: result,
        build: () => buildDraftSend(groupId, result, me, counterparty),
        send: createExpense,
      });
      switch (outcome.kind) {
        case "saved":
          return { expenseId: outcome.expenseId };
        case "refused":
          return { error: outcome.message };
        case "redirect":
          router.push(outcome.url);
          return { expenseId: "" };
        case "unresolved":
          return { unresolved: true };
      }
    },
    [groupId, me, counterparty, router],
  );

  if (!me || (resolving && !dm)) {
    return <ChatScreenSkeleton />;
  }

  if (activeResolveError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
        <p className="text-sm text-destructive-text">{activeResolveError}</p>
        <Button
          variant="link"
          pending={resolveRetrying}
          pendingLabel="Tentando…"
          onClick={handleRetryResolve}
        >
          Tentar novamente
        </Button>
      </div>
    );
  }

  if (!dm || !counterparty) return null;

  if (membershipError !== null) {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader back title={counterparty.name} />
        <div className="flex-1">
          <SyncErrorState
            message={ledgerErrorMessage(new LedgerError(membershipError))}
            retrying={membershipRetrying}
            onRetry={handleRetryMembership}
          />
        </div>
      </div>
    );
  }

  if (membership.status === "absent") {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader back title={counterparty.name} />
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <p role="alert" className="text-sm text-muted-foreground">
            Essa conversa não está disponível para sua conta.
          </p>
        </div>
      </div>
    );
  }

  if (membership.status === "loading") {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader back title={counterparty.name} />
        <ChatThreadSkeleton />
      </div>
    );
  }

  if (membership.status === "invited") {
    return (
      <>
        <ConversationInviteScreen
          counterparty={counterparty}
          onAccept={handleAccept}
          onDecline={handleDecline}
        />
        {declineDialog}
      </>
    );
  }

  return (
    <PullReveal
      ref={screenRef}
      className="h-full"
      enabled={gestureEnabled}
      hint={view === "profile" ? PROFILE_HINT : CHAT_HINT}
      onPull={view === "profile" ? closeProfile : showProfile}
    >
      <LayoutGroup>
        <div
          className="isolate mx-auto flex h-full min-h-0 w-full max-w-lg flex-col md:max-w-2xl"
          inert={view === "profile"}
          aria-hidden={view === "profile"}
        >
          <ScreenHeader
            back
            title={counterparty.name}
            subtitle={counterpartyDeparted ? undefined : `@${counterparty.handle}`}
            leading={
              <button
                type="button"
                ref={avatarButtonRef}
                aria-label={`Ver perfil de ${counterparty.name}`}
                onClick={() => { haptics.tap(); showProfile(); }}
                className="flex size-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <motion.span
                  layoutId={reduced ? undefined : personHeroLayoutId(counterpartyId)}
                  transition={springs.reveal}
                  className="block avatar-circle"
                >
                  <PullScale>
                    <UserAvatar id={counterparty.id} name={counterparty.name} avatarUrl={counterparty.avatarUrl} size="sm" />
                  </PullScale>
                </motion.span>
              </button>
            }
            onTitleClick={() => { haptics.tap(); showProfile(); }}
            titleClickLabel={`Ver perfil de ${counterparty.name}`}
          />
          {isGroupArchived(dm) && <ArchivedGroupBanner groupId={dm.group.id} kind="conversation" />}
          {declined && <ClosedConversationNotice />}
          {isCounterpartyPending ? (
            <div className="flex min-h-8 items-center justify-center border-y border-border bg-muted/40 px-4 py-0.5">
              <p className="text-center text-xs text-muted-foreground">
                Aguardando @{counterparty.handle} aceitar o convite
              </p>
            </div>
          ) : locked ? (
            <LockedGroupNotice personName={firstNameOf(counterparty.name)} onAsk={askForAccess} />
          ) : declined ? null : moneyRead !== "ready" ? (
            <ChatStrip className="min-h-13.5">
              <MoneyReadState status={moneyRead} variant="inline" retrying={moneyRetrying} onRetry={() => retryMoney([dm.group.id])} />
            </ChatStrip>
          ) : (
            <ChatBalanceStrip
              netCents={netCents}
              owedLabel={`${firstNameOf(counterparty.name)} te deve`}
              departedLabel={counterpartyDeparted ? `${counterparty.name} · saiu do grupo` : undefined}
              action={
                <ConversationPayButton
                  groupId={dm.group.id}
                  meId={me.id}
                  counterpartyId={counterpartyId}
                  counterpartyName={counterparty.name}
                  rows={debtRows}
                />
              }
            />
          )}
          {!locked && moneyRead === "ready" && counterpartyDeparted && netCents === 0 && (
            <div className="flex min-h-8 items-center justify-center border-y border-border bg-muted/40 px-4 py-0.5">
              <p className="text-center text-xs text-muted-foreground">
                Essa pessoa não participa mais desta conversa. O histórico foi mantido.
              </p>
            </div>
          )}
          {historyError !== null && (
            <div className={historyEmpty ? "min-h-0 flex-1 overflow-y-auto" : "shrink-0"}>
              <SyncErrorState
                message={ledgerErrorMessage(new LedgerError(historyError))}
                retrying={history.retrying}
                onRetry={handleRetryHistory}
              />
            </div>
          )}
          {(historyError === null || !historyEmpty) && (
            <div className="flex min-h-0 flex-1 flex-col justify-center">
              <ChatThread
                groupId={dm.group.id}
                meId={me.id}
                messages={conversation?.messages ?? []}
                events={events}
                settlements={locked ? NO_MONEY_ROWS : dm.settlements}
                expenses={locked ? NO_MONEY_ROWS : dm.recentExpenses}
                nameOf={nameOf}
                profileOf={profileOf}
                showSenderNames={false}
                loading={historyPending || olderPending}
                hasMore={conversation?.messageCursor !== null || conversation?.eventCursor !== null}
                acknowledgeThroughId={readableThroughId}
                onRenderedThrough={handleRenderedThrough}
                onLoadMore={handleLoadMore}
                pendingRoomId={pendingRoomId}
                onOpenRoom={openRoom}
                moneyHidden={locked}
                onOpenPerson={(id) => { if (id === counterpartyId) showProfile(); }}
              />
            </div>
          )}
          {!isCounterpartyPending && !counterpartyDeparted && groupId && !declined && locked && (
            <ChatInput
              key={dmScope}
              groupId={groupId}
              onSend={handleSendPlain}
              onError={handleSendPlainError}
            />
          )}
          {!isCounterpartyPending && !counterpartyDeparted && groupId && !declined && !locked && (
            <>
              <AnimatePresence>
                {chargeSheetOpen && (
                  <QuickChargeSheet
                    key={dmScope}
                    counterpartyName={counterparty.name}
                    counterpartyHandle={counterparty.handle}
                    currentUserHandle={me.handle}
                    onConfirm={handleQuickChargeConfirm}
                    onEdit={handleEditDraft}
                    onDismiss={() => {
                      if (chargeStatus !== "confirming") setChargeSheetOpen(false);
                    }}
                    onLeavePending={() => setChargeSheetOpen(false)}
                    status={chargeStatus}
                    errorMessage={chargeError}
                    frozen={dmPendingView(chargeEntry)?.view}
                    anchor={chargeAnchor}
                  />
                )}
              </AnimatePresence>
              {splitSheetOpen && (
                <QuickSplitSheet
                  key={`split:${dmScope}`}
                  onClose={() => setSplitSheetOpen(false)}
                  currentUserId={me.id}
                  currentUserHandle={me.handle}
                  counterparty={counterparty}
                  onConfirm={handleQuickSplitConfirm}
                  status={splitStatus}
                  errorMessage={splitError}
                  frozen={dmPendingView(splitEntry)?.view}
                />
              )}
              <ChatAiInput
                key={dmScope}
                groupId={dm.group.id}
                members={[
                  { handle: me.handle, name: me.name },
                  { handle: counterparty.handle, name: counterparty.name },
                ]}
                onSend={handleSend}
                onConfirmDraft={handleConfirmDraft}
                onEditDraft={handleEditDraft}
                pendingDraft={dmPendingView(draftEntry)}
                actions={
                  <ConversationQuickActions
                    onCharge={(trigger) => {
                      if (sending) return;
                      clearSettledDmAttempt(chargeAttempts, dmScope);
                      if (dmScope !== null) beginAttempt("dm-charge", dmScope);
                      setSplitSheetOpen(false);
                      setChargeAnchor(trigger);
                      setChargeSheetOpen((prev) => !prev);
                    }}
                    onSplit={() => {
                      if (sending) return;
                      clearSettledDmAttempt(splitAttempts, dmScope);
                      if (dmScope !== null) beginAttempt("dm-split", dmScope);
                      setChargeSheetOpen(false);
                      setSplitSheetOpen((prev) => !prev);
                    }}
                  />
                }
              />
            </>
          )}
        </div>
        <AnimatePresence initial={false}>
          {view === "profile" && (
            <ViewLayer
              key="profile"
              className="absolute inset-x-0 top-0 z-10 min-h-full bg-background"
              variants={reduced ? fade : viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <PersonProfile
                userId={counterpartyId}
                onBack={closeProfile}
                onMessage={closeProfile}
                heroLayoutId={reduced ? undefined : personHeroLayoutId(counterpartyId)}
              />
            </ViewLayer>
          )}
        </AnimatePresence>
      </LayoutGroup>
    </PullReveal>
  );
}

"use client";

import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ChatAiInput, type SendOutcome } from "@/components/chat/chat-ai-input";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatThread, isFinancialEvent } from "@/components/chat/chat-thread";
import { ConversationPayButton } from "@/components/chat/conversation-pay-button";
import { ConversationQuickActions } from "@/components/chat/conversation-quick-actions";
import {
  QuickChargeSheet,
  type QuickChargeStatus,
} from "@/components/chat/quick-charge-sheet";
import {
  QuickSplitSheet,
  type QuickSplitResult,
  type QuickSplitStatus,
} from "@/components/chat/quick-split-sheet";
import type { ChatExpenseResult } from "@/lib/chat-expense-parser";
import { PersonProfile } from "@/components/person/person-profile";
import { personHeroLayoutId } from "@/components/person/person-profile-view";
import { ChatBalanceStrip, ChatStrip } from "@/components/chat/chat-balance-strip";
import { GroupKeyringActions } from "@/components/keys/group-keyring-actions";
import { LockedGroupNotice } from "@/components/keys/locked-group-notice";
import { MoneyReadState } from "@/components/shared/money-read-state";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PullReveal, PullScale } from "@/components/shared/pull-reveal";
import { ViewLayer, viewLayerVariants } from "@/components/shared/view-layer";
import { firstNameOf } from "@/lib/people";
import { isGroupArchived } from "@/lib/group-lifecycle";
import { ScreenHeader } from "@/components/shared/screen-header";
import { ArchivedGroupBanner } from "@/components/shared/archived-group-banner";
import { ClosedConversationNotice } from "@/components/conversations/closed-conversation-notice";
import { haptics } from "@/hooks/use-haptics";
import { useOpenGroupRoom } from "@/hooks/use-open-group-room";
import { useAppViewport } from "@/hooks/use-app-viewport";
import { useInfoView } from "@/hooks/use-info-view";
import { useInvitationActions } from "@/hooks/use-invitation-actions";
import { fade, springs } from "@/lib/animations";
import { debtRowsForGroup } from "@/lib/ledger/debt-rows";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import { getAuthGeneration } from "@/lib/sync/client";
import { createExpense, markRead, sendMessage } from "@/lib/sync/mutations";
import {
  acceptInvitation,
  dmErrorMessage,
  getOrCreateDm,
} from "@/lib/sync/mutations-group";
import { reconcileChat } from "@/lib/sync/chat-reconcile";
import { subscribeChat } from "@/lib/sync/realtime";
import { SyncErrorState } from "@/components/shared/sync-error-state";
import { loadConversation, refreshGroup } from "@/lib/sync/refresh";
import { loadLedgerConversation, refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import {
  findDmGroup,
  selectDmMembership,
  selectMoneyRead,
  type DmMembershipView,
} from "@/stores/app-selectors";
import { conversationReadKey, groupReadKey, IDLE_READ, useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type {
  ExpenseHeader,
  ExpensePayload,
  Me,
  MutationAck,
  UserProfile,
} from "@/types/ledger";
import {
  dmExpenseHeader,
  dmExpensePayload,
  resolveDraftActors,
  resolveDraftExpense,
  wizardUrl,
} from "./conversation-expense-builder";
import { ConversationInviteScreen } from "./conversation-invite-screen";
interface ConversationPageClientProps {
  counterpartyId: string;
}

const NO_MONEY_ROWS: never[] = [];

const CHAT_HINT = { idle: "Puxe para ver o perfil", armed: "Solte para ver o perfil" };
const PROFILE_HINT = { idle: "Puxe para voltar", armed: "Solte para voltar" };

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

  const [chargeSheetOpen, setChargeSheetOpen] = useState(false);
  const [chargeAnchor, setChargeAnchor] = useState<HTMLElement | null>(null);
  const [chargeStatus, setChargeStatus] = useState<QuickChargeStatus>("idle");
  const [chargeError, setChargeError] = useState<string | undefined>();
  const [splitSheetOpen, setSplitSheetOpen] = useState(false);
  const [splitStatus, setSplitStatus] = useState<QuickSplitStatus>("idle");
  const [splitError, setSplitError] = useState<string | undefined>();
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
  const showProfile = useCallback(() => {
    if (chargeStatus === "confirming") return;
    setChargeSheetOpen(false);
    setSplitSheetOpen(false);
    openProfile();
  }, [chargeStatus, openProfile]);
  // The store's boundary is what the server can prove is contiguous; the
  // thread confirms it actually rendered that far before we acknowledge it.
  const readableThroughId = conversation?.reconcile.readableThroughMessageId ?? null;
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
  const conversationRead = useAppStore((s) =>
    dm ? (s.reads[conversationReadKey(dm.group.id)] ?? IDLE_READ) : IDLE_READ,
  );

  const chargeResetTimer = useRef<number | undefined>(undefined);
  const splitResetTimer = useRef<number | undefined>(undefined);
  const chargeKey = useRef(crypto.randomUUID());
  const splitKey = useRef(crypto.randomUUID());
  const draftKey = useRef(crypto.randomUUID());
  const requestedKeyRef = useRef<string | null>(null);
  const groupId = dm?.group.id ?? null;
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
      void getOrCreateDm(counterpartyId).catch((error) => {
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
      });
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
    requestDm(accountKey);
  }, [accountKey, dm, requestDm, resolveError]);

  useEffect(() => {
    return () => {
      clearTimeout(chargeResetTimer.current);
      clearTimeout(splitResetTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!groupId) return;
    return subscribeChat(groupId);
  }, [groupId, me?.id]);

  useEffect(() => {
    if (!groupId || !declined || membership.status !== "accepted") return;
    void refreshLedgerProjection(groupId).catch(() => {});
    void loadLedgerConversation(groupId).catch(() => {});
  }, [declined, groupId, membership.status]);

  const handleRetryHistory = useCallback(() => {
    if (groupId === null) return;
    reconcileChat(groupId);
  }, [groupId]);


  useEffect(() => {
    if (!groupId || !dm || dm.unreadCount === 0) return;
    // Acknowledge no farther than the contiguous prefix the thread has
    // actually rendered: a boundary beyond it would mark unseen messages read.
    const boundary = renderedThroughId;
    if (boundary === null || boundary !== readableThroughId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    markRead(groupId, boundary).catch(() => {});
  }, [dm, groupId, readableThroughId, renderedThroughId]);

  const handleRetryResolve = useCallback(() => {
    if (accountKey === null) return;
    setResolveError(null);
    requestDm(accountKey);
  }, [accountKey, requestDm]);
  const handleRetryMembership = useCallback(() => {
    if (!groupId) return;
    void refreshGroup(groupId).catch(() => {});
  }, [groupId]);
  const handleRetryMoney = useCallback(() => {
    if (!groupId) return;
    refreshGroup(groupId).catch((error: unknown) => toast.error(ledgerErrorMessage(error)));
  }, [groupId]);

  const handleLoadMore = useCallback(() => {
    if (!groupId) return;
    const conv = useAppStore.getState().conversations[groupId];
    if (conv === undefined) return;
    if (conv.messageCursor === null && conv.eventCursor === null) return;
    const page = declined
      ? loadLedgerConversation(groupId, { messageBefore: conv.messageCursor, eventBefore: conv.eventCursor })
      : loadConversation(groupId, {
          messageBefore: conv.messageCursor,
          eventBefore: conv.eventCursor,
        });
    page.catch((error) => toast.error(ledgerErrorMessage(error)));
  }, [declined, groupId]);

  const handleSend = useCallback(
    async (content: string): Promise<SendOutcome> => {
      // A missing group is a real failure, not a silent no-op that would let
      // the input discard what the user typed.
      if (!groupId) {
        return { ok: false, message: "Conversa indisponível." };
      }
      try {
        await sendMessage(groupId, content);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: ledgerErrorMessage(error) };
      }
    },
    [groupId],
  );

  const handleSendPlain = useCallback(
    async (content: string) => {
      if (!groupId) throw new LedgerError("unknown");
      await sendMessage(groupId, content);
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

  const createDmExpense = useCallback(
    async (
      clientId: string,
      header: ExpenseHeader,
      payload: ExpensePayload,
    ): Promise<MutationAck> => {
      if (!groupId) throw new Error("no_group");
      return await createExpense({ groupId, clientId, header, payload });
    },
    [groupId],
  );
  const handleQuickChargeConfirm = useCallback(
    async (result: ChatExpenseResult) => {
      if (!me || !counterparty) return;
      const actorResult = resolveDraftActors(
        {
          ...result,
          splitType: "equal",
        },
        me,
        counterparty,
      );
      if (actorResult.kind === "error") {
        setChargeStatus("error");
        setChargeError(actorResult.message);
        return;
      }
      setChargeStatus("confirming");
      setChargeError(undefined);
      const payerIsSelf = actorResult.actors.payerId === me.id;
      const header = dmExpenseHeader(result.title || "Cobrança", result.amountCents, null);
      const payload = dmExpensePayload(
        me,
        counterparty.id,
        payerIsSelf ? [0, result.amountCents] : [result.amountCents, 0],
        payerIsSelf ? 0 : 1,
        result.amountCents,
      );
      try {
        const latestActors = resolveDraftActors(
          {
            ...result,
            splitType: "equal",
          },
          me,
          counterparty,
        );
        if (latestActors.kind === "error") {
          setChargeStatus("error");
          setChargeError(latestActors.message);
          return;
        }
        await createDmExpense(chargeKey.current, header, payload);
        setChargeStatus("confirmed");
        haptics.success();
        chargeKey.current = crypto.randomUUID();
        chargeResetTimer.current = window.setTimeout(() => {
          setChargeSheetOpen(false);
          setChargeStatus("idle");
        }, 1200);
      } catch (error) {
        setChargeStatus("error");
        setChargeError(ledgerErrorMessage(error));
      }
    },
    [me, counterparty, createDmExpense],
  );

  const handleQuickSplitConfirm = useCallback(
    async (result: QuickSplitResult) => {
      if (!me || !counterparty) return;
      const actorResult = resolveQuickSplitActors(result, me, counterparty);
      if (actorResult.kind === "error") {
        setSplitStatus("error");
        setSplitError(actorResult.message);
        return;
      }
      setSplitStatus("confirming");
      setSplitError(undefined);
      const header = dmExpenseHeader(result.title, result.amountCents, null);
      const payload = dmExpensePayload(
        me,
        counterparty.id,
        [actorResult.myShare, actorResult.otherShare],
        actorResult.payerIndex,
        result.amountCents,
      );
      try {
        const latestActors = resolveQuickSplitActors(result, me, counterparty);
        if (latestActors.kind === "error") {
          setSplitStatus("error");
          setSplitError(latestActors.message);
          return;
        }
        await createDmExpense(splitKey.current, header, payload);
        setSplitStatus("confirmed");
        haptics.success();
        splitKey.current = crypto.randomUUID();
        splitResetTimer.current = window.setTimeout(() => {
          setSplitSheetOpen(false);
          setSplitStatus("idle");
        }, 1200);
      } catch (error) {
        setSplitStatus("error");
        setSplitError(ledgerErrorMessage(error));
      }
    },
    [me, counterparty, createDmExpense],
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
    async (
      result: ChatExpenseResult,
    ): Promise<{ expenseId: string } | { error: string }> => {
      if (!groupId || !me || !counterparty) return { error: "Conversa não disponível." };
      const actorResult = resolveDraftActors(result, me, counterparty);
      if (actorResult.kind === "error") return { error: actorResult.message };

      const resolution = resolveDraftExpense(groupId, me, counterparty, result);
      if (resolution.kind === "wizard") {
        const latestActors = resolveDraftActors(result, me, counterparty);
        if (latestActors.kind === "error") return { error: latestActors.message };
        router.push(wizardUrl(groupId, result, latestActors.actors));
        return { expenseId: "" };
      }
      if (resolution.kind === "error") {
        return { error: resolution.message };
      }
      try {
        const latestActors = resolveDraftActors(result, me, counterparty);
        if (latestActors.kind === "error") return { error: latestActors.message };
        const ack = await createDmExpense(draftKey.current, resolution.header, resolution.payload);
        draftKey.current = crypto.randomUUID();
        return { expenseId: ack.expenseId ?? "" };
      } catch (error) {
        return { error: ledgerErrorMessage(error) };
      }
    },
    [groupId, me, counterparty, createDmExpense, router],
  );

  if (!me || (resolving && !dm)) {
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

  if (activeResolveError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
        <p className="text-sm text-destructive-text">{activeResolveError}</p>
        <button onClick={handleRetryResolve} className="min-h-11 text-sm text-primary-text underline">
          Tentar novamente
        </button>
      </div>
    );
  }

  if (!dm || !counterparty) return null;

  if (membership.status === "error") {
    return (
      <div className="flex h-full flex-col">
        <ScreenHeader back title={counterparty.name} />
        <div className="flex-1">
          <SyncErrorState
            message={ledgerErrorMessage(new LedgerError(membership.code))}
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
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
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
                  style={{ borderRadius: "50%" }}
                  className="block"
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
            <LockedGroupNotice variant="full" />
          ) : declined ? null : moneyRead !== "ready" ? (
            <ChatStrip className="min-h-13.5">
              <MoneyReadState status={moneyRead} variant="inline" onRetry={handleRetryMoney} />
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
          {conversationRead.status === "error" &&
          (conversation?.messages.length ?? 0) === 0 &&
          (conversation?.events.length ?? 0) === 0 ? (
            <div className="flex-1">
              <SyncErrorState
                message={ledgerErrorMessage(new LedgerError(conversationRead.code))}
                onRetry={handleRetryHistory}
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col justify-center">
              <GroupKeyringActions groupId={dm.group.id} variant="chat" />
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
            <ChatInput onSend={handleSendPlain} onError={handleSendPlainError} />
          )}
          {!isCounterpartyPending && !counterpartyDeparted && groupId && !declined && !locked && (
            <>
              <AnimatePresence>
                {chargeSheetOpen && (
                  <QuickChargeSheet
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
                    anchor={chargeAnchor}
                  />
                )}
              </AnimatePresence>
              <QuickSplitSheet
                open={splitSheetOpen}
                onClose={() => setSplitSheetOpen(false)}
                currentUserId={me.id}
                currentUserHandle={me.handle}
                counterparty={counterparty}
                onConfirm={handleQuickSplitConfirm}
                status={splitStatus}
                errorMessage={splitError}
              />
              <ChatAiInput
                groupId={dm.group.id}
                members={[
                  { handle: me.handle, name: me.name },
                  { handle: counterparty.handle, name: counterparty.name },
                ]}
                onSend={handleSend}
                onConfirmDraft={handleConfirmDraft}
                onEditDraft={handleEditDraft}
                actions={
                  <ConversationQuickActions
                    onCharge={(trigger) => {
                      if (chargeStatus === "confirming") return;
                      setSplitSheetOpen(false);
                      setChargeStatus("idle");
                      setChargeError(undefined);
                      setChargeAnchor(trigger);
                      setChargeSheetOpen((prev) => !prev);
                    }}
                    onSplit={() => {
                      if (chargeStatus === "confirming") return;
                      setChargeSheetOpen(false);
                      setSplitStatus("idle");
                      setSplitError(undefined);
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

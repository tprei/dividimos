
import { getAuthGeneration, rpcVoid } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { loadConversation, refreshGroup } from "@/lib/sync/refresh";
import { useAppStore } from "@/stores/app-store";
import type { ChatMessage } from "@/types/ledger";
import { prepareSealedChatSend } from "./sealed-chat-send";
import { applySettlementDelta } from "@/lib/ledger/apply";
import { decodeChatMessage, decodeMutationAck } from "@/lib/ledger/decode";
import { rpc } from "@/lib/sync/client";
import type { GroupSnapshot, MutationAck, Settlement } from "@/types/ledger";

export type RollbackStep = () => void;

export function rollbackAndReconcile(
  rollback: RollbackStep[],
  groupId: string | undefined,
  error: unknown,
  reconcile: (groupId: string) => Promise<void>,
): never {
  for (const step of rollback) step();
  if (groupId) void reconcileWithRetry(reconcile, groupId);
  throw error;
}

/** What a dispatch achieved, as reported by /api/notify. */
export interface NotifyOutcome {
  sent: number;
  cleaned: number;
  failed: number;
  recipients: number;
  skipped: number;
}

/**
 * Dispatches notifications for an event and reports what happened. `null`
 * means the request itself never produced an answer, which is not evidence of
 * delivery either way.
 */
export async function dispatchNotification(
  eventId: number,
): Promise<NotifyOutcome | null> {
  try {
    const response = await fetch("/api/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId }),
    });
    if (!response.ok) return null;
    if (response.status === 204) {
      return { sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 };
    }
    const body = (await response.json()) as Partial<NotifyOutcome>;
    return {
      sent: body.sent ?? 0,
      cleaned: body.cleaned ?? 0,
      failed: body.failed ?? 0,
      recipients: body.recipients ?? 0,
      skipped: body.skipped ?? 0,
    };
  } catch {
    return null;
  }
}

export function notify(eventId: number | null): void {
  if (eventId === null) return;
  fetch("/api/notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId }),
    keepalive: true,
  })
    .then((response) => response.arrayBuffer())
    .catch(() => undefined);
}

type DraftRevocation = "unauthenticated" | "not_a_member" | "stale_account_key";

type ChatDraft = {
  auth: number;
  groupId: string;
  senderId: string;
  /** Undefined until the group is first seen; set once and then never silently changed. */
  acceptedAt: string | null | undefined;
  text: string;
  prepared: ReturnType<typeof prepareSealedChatSend>;
  flight?: Promise<ChatMessage>;
  provisional?: ChatMessage;
  abandoned?: true;
  revoked?: DraftRevocation;
};

// Composer drafts; never persisted. The prepared handle owns the sealed tuple
// and all decisions about resealing.
const drafts = new Map<string, ChatDraft>();

function draftKey(groupId: string, clientId: string): string {
  // Neither UUID can contain a colon.
  return `${groupId}:${clientId}`;
}

function removeProvisional(draft: ChatDraft): void {
  const row = draft.provisional;
  if (row === undefined) return;
  draft.provisional = undefined;
  const state = useAppStore.getState();
  const conversation = state.conversations[draft.groupId];
  if (conversation === undefined) return;
  // The reducer may already have replaced this object with a server row or
  // tombstone for the same clientId. Only remove the object we inserted.
  const index = conversation.messages.indexOf(row);
  if (index === -1) return;
  const messages = conversation.messages.slice();
  messages.splice(index, 1);
  state.patch((s) => ({
    conversations: { ...s.conversations, [draft.groupId]: { ...conversation, messages } },
  }));
}

function releaseDraft(key: string, draft: ChatDraft): void {
  if (drafts.get(key) === draft) drafts.delete(key);
}

/** Retire an edited, discarded or unmounted draft. A dispatched send is not cancellable. */
export function abandonChatDraft(groupId: string, clientId: string): void {
  const key = draftKey(groupId, clientId);
  const draft = drafts.get(key);
  if (draft === undefined) return;
  draft.abandoned = true;
  if (draft.flight === undefined) releaseDraft(key, draft);
  removeProvisional(draft);
}

export function isChatDraftRevoked(groupId: string, clientId: string): boolean {
  return drafts.get(draftKey(groupId, clientId))?.revoked !== undefined;
}

/** Server timestamps use microseconds; keep local sends in the same order. */
let optimisticCounter = 0;

function optimisticCreatedAt(): string {
  optimisticCounter = (optimisticCounter + 1) % 1000;
  const now = new Date();
  const micros = String(optimisticCounter).padStart(3, "0");
  return `${now.toISOString().slice(0, 23)}${micros}Z`;
}

export async function sendMessage(groupId: string, content: string): Promise<ChatMessage> {
  const generation = getAuthGeneration();
  const store = useAppStore.getState();
  const me = store.me;
  if (!me) throw new LedgerError("unauthenticated");

  const clientId = crypto.randomUUID();

  store.applyConversation(groupId, {
    kind: "broadcast",
    messages: [
      {
        id: clientId,
        clientId,
        groupId,
        senderId: me.id,
        content,
        erased: false,
        createdAt: optimisticCreatedAt(),
        sender: { id: me.id, handle: me.handle, name: me.name, avatarUrl: me.avatarUrl, isBot: me.isBot },
      },
    ],
    events: [],
  });

  try {
    const ack = await rpc(
      "send_message",
      { p_client_id: clientId, p_group_id: groupId, p_content: content },
      decodeChatMessage,
    );
    if (getAuthGeneration() !== generation) throw new LedgerError("unauthenticated");
    // The shared reducer keys by clientId, so this replaces the provisional
    // row rather than adding a duplicate.
    useAppStore
      .getState()
      .applyConversation(groupId, { kind: "broadcast", messages: [ack], events: [] });
    return ack;
  } catch (error) {
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile([removeOptimisticMessage(groupId, clientId)], groupId, error, reloadConversation);
  }
}

export async function markRead(groupId: string, lastReadMessageId: string): Promise<void> {
  try {
    await rpcVoid("mark_read", {
      p_group_id: groupId,
      p_last_read_message_id: lastReadMessageId,
    });
    await refreshGroup(groupId);
  } catch (error) {
    rollbackAndReconcile([], groupId, error, refreshGroup);
  }
}

export {
  createExpense,
  editExpense,
  deleteExpense,
  restoreExpense,
  expenseGroupId,
} from "./encrypted-expense-mutations";

export async function recordSettlement(input: {
  groupId: string;
  operationId: string;
  fromUserId: string;
  toUserId: string;
  amountCents: number;
  allowOverpay?: boolean;
}): Promise<MutationAck> {
  const { groupId, operationId, fromUserId, toUserId, amountCents, allowOverpay } = input;
  const store = useAppStore.getState();
  const me = store.me;
  if (!me) throw new LedgerError("unauthenticated");

  const now = new Date().toISOString();
  const optimistic: Settlement = {
    id: operationId,
    operationId,
    groupId,
    fromUserId,
    toUserId,
    amountCents,
    status: "confirmed",
    createdBy: me.id,
    createdAt: now,
    confirmedAt: now,
    voidedAt: null,
    voidedBy: null,
  };

  const rollback: RollbackStep[] = [];
  const priorGroup = store.groups[groupId];
  if (priorGroup) {
    const patchedGroup: GroupSnapshot = {
      ...priorGroup,
      settlements: [...priorGroup.settlements, optimistic],
      balances: applySettlementDelta(priorGroup.balances, { fromUserId, toUserId, amountCents }, 1),
    };
    store.patch((s) => ({
      groups: s.groups[groupId] ? { ...s.groups, [groupId]: patchedGroup } : s.groups,
    }));
    rollback.push(revertGroup(groupId, patchedGroup, priorGroup));
  }

  try {
    const ack = await rpc(
      "record_settlement",
      {
        p_operation_id: operationId,
        p_group_id: groupId,
        p_from_user_id: fromUserId,
        p_to_user_id: toUserId,
        p_amount_cents: amountCents,
        p_allow_overpay: allowOverpay ?? false,
      },
      decodeMutationAck,
    );
    const settlementId = ack.settlementId;
    if (settlementId) {
      useAppStore.getState().patch((s) => {
        const group = s.groups[groupId];
        if (!group) return {};
        return {
          groups: {
            ...s.groups,
            [groupId]: {
              ...group,
              settlements: group.settlements.map((item) =>
                item.id === operationId ? { ...item, id: settlementId } : item,
              ),
            },
          },
        };
      });
    }
    void refreshGroup(groupId);
    notify(ack.eventId);
    return ack;
  } catch (error) {
    rollbackAndReconcile(rollback, groupId, error, refreshGroup);
  }
}


export async function voidSettlement(
  groupId: string,
  settlementId: string,
): Promise<MutationAck> {
  const store = useAppStore.getState();
  const priorGroup = store.groups[groupId];

  const rollback: RollbackStep[] = [];
  if (priorGroup) {
    const applied = priorGroup.settlements.find((s) => s.id === settlementId);
    const balances = applied
      ? applySettlementDelta(priorGroup.balances, { ...applied, fromUserId: applied.fromUserId ?? applied.fromId ?? "" }, -1)
      : priorGroup.balances;
    const patchedGroup: GroupSnapshot = {
      ...priorGroup,
      settlements: priorGroup.settlements.filter((s) => s.id !== settlementId),
      balances,
    };
    store.patch((s) => ({
      groups: s.groups[groupId] ? { ...s.groups, [groupId]: patchedGroup } : s.groups,
    }));
    rollback.push(revertGroup(groupId, patchedGroup, priorGroup));
  }

  try {
    const ack = await rpc("void_settlement", { p_settlement_id: settlementId }, decodeMutationAck);
    void refreshGroup(groupId);
    notify(ack.eventId);
    return ack;
  } catch (error) {
    rollbackAndReconcile(rollback, groupId, error, refreshGroup);
  }
}

const RECONCILE_MAX_ATTEMPTS = 4;
const RECONCILE_BACKOFF_MS = 500;

/** The refresh that should converge the store usually lands in the same network flap that failed the mutation, so without retries a wrong balance can stay on screen until the next broadcast or reload. */
async function reconcileWithRetry(
  reconcile: (groupId: string) => Promise<void>,
  groupId: string,
): Promise<void> {
  for (let attempt = 1; attempt <= RECONCILE_MAX_ATTEMPTS; attempt += 1) {
    try {
      await reconcile(groupId);
      return;
    } catch {
      if (attempt === RECONCILE_MAX_ATTEMPTS) return;
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, RECONCILE_BACKOFF_MS * 2 ** (attempt - 1));
      await promise;
    }
  }
}

/** Restores `prior` only while the store still holds the entry this mutation wrote — a concurrent server refresh replaces it and wins. */
function revertGroup(groupId: string, patched: GroupSnapshot, prior: GroupSnapshot): RollbackStep {
  return () => {
    if (useAppStore.getState().groups[groupId] !== patched) return;
    useAppStore.getState().patch((s) => ({ groups: { ...s.groups, [groupId]: prior } }));
  };
}

function removeOptimisticMessage(groupId: string, clientId: string): RollbackStep {
  return () => {
    useAppStore.getState().patch((s) => {
      const conversation = s.conversations[groupId];
      if (!conversation) return {};
      const messages = conversation.messages.filter((m) => m.clientId !== clientId);
      if (messages.length === conversation.messages.length) return {};
      return {
        conversations: { ...s.conversations, [groupId]: { ...conversation, messages } },
      };
    });
  };
}

/**
 * Creates a group and its first expense in one server transaction.
 *
 * There is no optimistic patch here: the group does not exist yet, so there
 * is nothing in the store to patch and nothing to roll back. The caller
 * refreshes from the ack.
 */
async function reloadConversation(groupId: string): Promise<void> {
  await loadConversation(groupId);
}

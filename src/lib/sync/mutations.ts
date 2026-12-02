import { decodeChatMessage } from "@/lib/ledger/decode";
import { getAuthGeneration, rpc, rpcVoid } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { loadConversation, refreshGroup } from "@/lib/sync/refresh";
import { useAppStore } from "@/stores/app-store";
import type { ChatMessage } from "@/types/ledger";
import { rollbackAndReconcile, type RollbackStep } from "./mutation-outcome";

export { dispatchNotification, notify, rollbackAndReconcile, type NotifyOutcome, type RollbackStep } from "./mutation-outcome";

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

/** Reconciler shape for rollbackAndReconcile: reloads the newest page. */
async function reloadConversation(groupId: string): Promise<void> {
  await loadConversation(groupId);
}
/**
 * Provisional timestamp for an optimistic row. Server rows carry microsecond
 * precision, so a millisecond `Date` string would sort ambiguously against
 * them; the counter keeps successive local sends strictly ordered.
 */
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
} from "./encrypted-expense-mutations";
export { recordSettlement, voidSettlement } from "./encrypted-settlement-mutations";

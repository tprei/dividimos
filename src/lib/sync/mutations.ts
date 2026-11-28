import { applyExpenseDelta, applySettlementDelta } from "@/lib/ledger/apply";
import { decodeChatMessage, decodeMutationAck } from "@/lib/ledger/decode";
import { getAuthGeneration, rpc, rpcVoid } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { loadConversation, refreshExpense, refreshGroup } from "@/lib/sync/refresh";
import { useAppStore } from "@/stores/app-store";
import type {
  ChatMessage,
  ExpenseDetail,
  ExpenseSummary,
  GroupSnapshot,
  MutationAck,
  Settlement,
} from "@/types/ledger";
import { notify, rollbackAndReconcile, type RollbackStep } from "./mutation-outcome";

export { dispatchNotification, notify, rollbackAndReconcile, type NotifyOutcome, type RollbackStep } from "./mutation-outcome";

/** Restores `prior` only while the store still holds the entry this mutation wrote — a concurrent server refresh replaces it and wins. */
function revertGroup(groupId: string, patched: GroupSnapshot, prior: GroupSnapshot): RollbackStep {
  return () => {
    if (useAppStore.getState().groups[groupId] !== patched) return;
    useAppStore.getState().patch((s) => ({ groups: { ...s.groups, [groupId]: prior } }));
  };
}

function revertExpenseSummary(expenseId: string, patched: ExpenseSummary, prior: ExpenseSummary): RollbackStep {
  return () => {
    if (useAppStore.getState().expenses[expenseId] !== patched) return;
    useAppStore.getState().patch((s) => ({ expenses: { ...s.expenses, [expenseId]: prior } }));
  };
}

function revertExpenseDetail(expenseId: string, patched: ExpenseDetail, prior: ExpenseDetail): RollbackStep {
  return () => {
    if (useAppStore.getState().expenseDetails[expenseId] !== patched) return;
    useAppStore.getState().patch((s) => ({ expenseDetails: { ...s.expenseDetails, [expenseId]: prior } }));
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

export async function deletePlaintextExpense(expenseId: string): Promise<MutationAck> {
  const store = useAppStore.getState();
  const me = store.me;
  if (!me) throw new LedgerError("unauthenticated");

  const summary = store.expenses[expenseId];
  const detail = store.expenseDetails[expenseId];
  const groupId = summary?.groupId ?? detail?.expense.groupId;
  const group = groupId ? store.groups[groupId] : undefined;

  let balances = group?.balances;
  if (group && detail?.current.payload) {
    balances = applyExpenseDelta(group.balances, detail.current.payload, -1);
  }

  const deletedAt = new Date().toISOString();
  const patchedSummary: ExpenseSummary | null = summary ? { ...summary, status: "deleted" } : null;
  const patchedDetail: ExpenseDetail | null = detail
    ? {
        ...detail,
        expense: { ...detail.expense, status: "deleted", deletedAt, deletedBy: me.id },
      }
    : null;
  const patchedGroup = groupId && group && balances ? { ...group, balances } : null;

  const rollback: RollbackStep[] = [];
  store.patch((s) => ({
    ...(patchedSummary ? { expenses: { ...s.expenses, [expenseId]: patchedSummary } } : {}),
    ...(patchedDetail ? { expenseDetails: { ...s.expenseDetails, [expenseId]: patchedDetail } } : {}),
    ...(patchedGroup && groupId ? { groups: { ...s.groups, [groupId]: patchedGroup } } : {}),
  }));
  if (patchedSummary && summary) rollback.push(revertExpenseSummary(expenseId, patchedSummary, summary));
  if (patchedDetail && detail) rollback.push(revertExpenseDetail(expenseId, patchedDetail, detail));
  if (patchedGroup && group && groupId) rollback.push(revertGroup(groupId, patchedGroup, group));

  try {
    const ack = await rpc("delete_expense", { p_expense_id: expenseId }, decodeMutationAck);
    void refreshExpense(expenseId);
    void refreshGroup(ack.groupId);
    notify(ack.eventId);
    return ack;
  } catch (error) {
    rollbackAndReconcile(rollback, groupId, error, refreshGroup);
  }
}

export async function restorePlaintextExpense(expenseId: string): Promise<MutationAck> {
  const store = useAppStore.getState();
  const summary = store.expenses[expenseId];
  const detail = store.expenseDetails[expenseId];
  const groupId = summary?.groupId ?? detail?.expense.groupId;
  const group = groupId ? store.groups[groupId] : undefined;

  let balances = group?.balances;
  if (group && detail?.current.payload) {
    balances = applyExpenseDelta(group.balances, detail.current.payload, 1);
  }

  const patchedSummary: ExpenseSummary | null = summary ? { ...summary, status: "active" } : null;
  const patchedDetail: ExpenseDetail | null = detail
    ? {
        ...detail,
        expense: { ...detail.expense, status: "active", deletedAt: null, deletedBy: null },
      }
    : null;
  const patchedGroup = groupId && group && balances ? { ...group, balances } : null;

  const rollback: RollbackStep[] = [];
  store.patch((s) => ({
    ...(patchedSummary ? { expenses: { ...s.expenses, [expenseId]: patchedSummary } } : {}),
    ...(patchedDetail ? { expenseDetails: { ...s.expenseDetails, [expenseId]: patchedDetail } } : {}),
    ...(patchedGroup && groupId ? { groups: { ...s.groups, [groupId]: patchedGroup } } : {}),
  }));
  if (patchedSummary && summary) rollback.push(revertExpenseSummary(expenseId, patchedSummary, summary));
  if (patchedDetail && detail) rollback.push(revertExpenseDetail(expenseId, patchedDetail, detail));
  if (patchedGroup && group && groupId) rollback.push(revertGroup(groupId, patchedGroup, group));

  try {
    const ack = await rpc("restore_expense", { p_expense_id: expenseId }, decodeMutationAck);
    void refreshExpense(expenseId);
    void refreshGroup(ack.groupId);
    notify(ack.eventId);
    return ack;
  } catch (error) {
    rollbackAndReconcile(rollback, groupId, error, refreshGroup);
  }
}

export async function recordPlaintextSettlement(input: {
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
      balances: applySettlementDelta(priorGroup.balances, optimistic, 1),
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


export async function voidPlaintextSettlement(
  groupId: string,
  settlementId: string,
): Promise<MutationAck> {
  const store = useAppStore.getState();
  const priorGroup = store.groups[groupId];

  const rollback: RollbackStep[] = [];
  if (priorGroup) {
    const applied = priorGroup.settlements.find((s) => s.id === settlementId);
    const balances = applied
      ? applySettlementDelta(priorGroup.balances, applied, -1)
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

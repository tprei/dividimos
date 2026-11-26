import { useAppStore } from "@/stores/app-store";
import type { ExpenseHeader, ExpensePayload, MutationAck } from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { refreshLedgerExpense, refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import type { ExpenseAppendAck } from "./ledger-append-args";
import { decodeLedgerExpenseContext } from "./ledger-wire";
import { appendExpenseDeletion, appendExpenseEdit, appendExpenseRestore, appendNewExpense } from "./ledger-write";
import { notify, rollbackAndReconcile } from "./mutations";

export type ExpenseMutationAck = MutationAck & { expenseId: string; versionNo: number };

/** The group of an expense the store holds, else the locator's answer for this account. */
async function expenseGroupId(expenseId: string): Promise<string> {
  const { expenseDetails, expenses } = useAppStore.getState();
  const loaded = expenseDetails[expenseId]?.expense.groupId ?? expenses[expenseId]?.groupId;
  if (loaded !== undefined) return loaded;
  const auth = getAuthGeneration();
  const { groupId } = await rpc("get_ledger_expense_context", { p_expense_id: expenseId }, decodeLedgerExpenseContext);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return groupId;
}

/**
 * Runs a signed append, which shows itself over the fold until the server
 * keeps or refuses it and then checks its own verdict. A refusal reconciles
 * the group; a confirmed write stays a success when the reads after it fail,
 * since those failures are published as read status. The group projection
 * carries only recent rows, so a later version also rereads its expense,
 * whose detail replaces the summary wherever it is listed.
 */
async function confirmedExpenseWrite(input: {
  groupId: string;
  write: () => Promise<ExpenseAppendAck>;
}): Promise<ExpenseMutationAck> {
  const { groupId } = input;
  const auth = getAuthGeneration();
  let ack: ExpenseAppendAck;
  try {
    ack = await input.write();
  } catch (error) {
    if (getAuthGeneration() !== auth) throw error;
    rollbackAndReconcile([], groupId, error, refreshLedgerProjection);
  }
  refreshLedgerProjection(groupId).catch(() => undefined);
  if (ack.versionNo > 1) refreshLedgerExpense(ack.expenseId).catch(() => undefined);
  notify(ack.eventId);
  return { groupId, ledgerVersion: ack.ledgerVersion, eventId: ack.eventId, expenseId: ack.expenseId, versionNo: ack.versionNo };
}

/** The client id doubles as the expense id, so a retry of the same draft can only ever store one expense. */
export function createExpense(input: {
  groupId: string;
  clientId: string;
  header: ExpenseHeader;
  payload: ExpensePayload;
}): Promise<ExpenseMutationAck> {
  const { groupId, clientId, header, payload } = input;
  return confirmedExpenseWrite({
    groupId,
    write: () => appendNewExpense({
      groupId,
      expenseId: clientId,
      clientId,
      header,
      payload,
      assignmentRoomId: null,
      receiptAccessKey: header.receiptAccessKey ?? null,
    }),
  });
}

/** Sends the version the editor started from; a newer stored version refuses the edit instead of rebasing it. */
export async function editExpense(input: {
  expenseId: string;
  expectedVersionNo: number;
  header: ExpenseHeader;
  payload: ExpensePayload;
}): Promise<ExpenseMutationAck> {
  const groupId = await expenseGroupId(input.expenseId);
  return confirmedExpenseWrite({ groupId, write: () => appendExpenseEdit({ ...input, groupId }) });
}

export async function deleteExpense(expenseId: string): Promise<ExpenseMutationAck> {
  const groupId = await expenseGroupId(expenseId);
  return confirmedExpenseWrite({ groupId, write: () => appendExpenseDeletion({ expenseId, groupId }) });
}

export async function restoreExpense(expenseId: string): Promise<ExpenseMutationAck> {
  const groupId = await expenseGroupId(expenseId);
  return confirmedExpenseWrite({ groupId, write: () => appendExpenseRestore({ expenseId, groupId }) });
}

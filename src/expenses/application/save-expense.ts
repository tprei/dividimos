import { useAppStore } from "@/store/app-store";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { refreshLedgerProjection } from "@/groups/application/load-group";
import { LedgerError } from "@/shared/kernel/request-error";
import type { ExpenseAppendAck } from "@/ledger/infrastructure/append-wire";
import { refreshExpense } from "./load-expenses";
import { decodeLedgerExpenseContext } from "@/ledger/infrastructure/ledger-wire";
import { appendExpenseDeletion, appendExpenseEdit, appendExpenseRestore, appendNewExpense } from "./append-expense";
import type { DeleteIntent, EditIntent, RestoreIntent } from "@/ledger/application/write-intent";
import { notify, type PushPreviewScope } from "@/notifications/application/announce-event";
import { rollbackAndReconcile } from "@/shared/backend/rollback";

export type ExpenseMutationAck = MutationAck & { expenseId: string; versionNo: number };

/** The group of an expense the store holds, else the locator's answer for this account. */
export async function expenseGroupId(expenseId: string): Promise<string> {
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
  kind: PushPreviewScope["kind"];
  write: () => Promise<ExpenseAppendAck>;
}): Promise<ExpenseMutationAck> {
  const { groupId, kind } = input;
  const auth = getAuthGeneration();
  let ack: ExpenseAppendAck;
  try {
    ack = await input.write();
  } catch (error) {
    rollbackAndReconcile([], groupId, error, refreshLedgerProjection, auth);
  }
  refreshLedgerProjection(groupId).catch(() => undefined);
  if (ack.versionNo > 1) refreshExpense(ack.expenseId).catch(() => undefined);
  if (ack.eventId !== null) notify(ack.eventId, { groupId, kind });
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
    kind: "expense_created",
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
export function editExpense(intent: EditIntent): Promise<ExpenseMutationAck> {
  return confirmedExpenseWrite({ groupId: intent.groupId, kind: "expense_edited", write: () => appendExpenseEdit(intent) });
}

export function deleteExpense(intent: DeleteIntent): Promise<ExpenseMutationAck> {
  return confirmedExpenseWrite({ groupId: intent.groupId, kind: "expense_deleted", write: () => appendExpenseDeletion(intent) });
}

export function restoreExpense(intent: RestoreIntent): Promise<ExpenseMutationAck> {
  return confirmedExpenseWrite({ groupId: intent.groupId, kind: "expense_restored", write: () => appendExpenseRestore(intent) });
}

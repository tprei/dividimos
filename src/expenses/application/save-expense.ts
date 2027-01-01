import { useAppStore } from "@/store/app-store";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import { rpc } from "@/shared/backend/rpc";
import { readGroup } from "@/groups/application/read-group";
import type { ExpenseAppendAck } from "@/ledger/infrastructure/append-wire";
import { loadExpense } from "./load-expenses";
import { decodeLedgerExpenseContext } from "@/ledger/infrastructure/ledger-wire";
import { appendNewExpense } from "./append-expense";
import { appendExpenseDeletion, appendExpenseEdit, appendExpenseRestore, type BeforeSend } from "./change-expense";
import type { DeleteIntent, EditIntent, RestoreIntent } from "@/ledger/application/write-intent";
import { notify, type PushPreviewScope } from "@/notifications/application/announce-event";
import { reconcileAndThrow } from "@/shared/backend/rollback";
import { RequestError } from "@/shared/kernel/request-error";
import { currentSession } from "@/shared/backend/session";

export type ExpenseMutationAck = MutationAck & { expenseId: string; versionNo: number };

/** The group of an expense the store holds, else the locator's answer for this account. */
export async function expenseGroupId(expenseId: string): Promise<string> {
  const { expenseDetails, expenses } = useAppStore.getState();
  const loaded = expenseDetails[expenseId]?.expense.groupId ?? expenses[expenseId]?.groupId;
  if (loaded !== undefined) return loaded;
  const session = currentSession();
  const { groupId } = await rpc("get_ledger_expense_context", { p_expense_id: expenseId }, decodeLedgerExpenseContext);
  session.assertCurrent();
  return groupId;
}

/**
 * Whether the server holds this bill and nobody deleted it. It reads the bill again, because the
 * store can still show one whose append was just refused. Without an answer the save stays unconfirmed.
 */
export async function isExpenseRecorded(expenseId: string): Promise<boolean> {
  try {
    await loadExpense(expenseId);
  } catch (error) {
    if (error instanceof RequestError && error.code === "not_a_member") return false;
    throw new RequestError("write_unconfirmed", { cause: error });
  }
  return useAppStore.getState().expenseDetails[expenseId]?.expense.status !== "deleted";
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
  const session = currentSession();
  let ack: ExpenseAppendAck;
  try {
    ack = await input.write();
  } catch (error) {
    reconcileAndThrow(groupId, error, readGroup, session);
  }
  readGroup(groupId).catch(() => undefined);
  if (ack.versionNo > 1) loadExpense(ack.expenseId).catch(() => undefined);
  if (ack.eventId !== null) notify(ack.eventId, { groupId, kind });
  return {
    groupId,
    ledgerVersion: ack.ledgerVersion,
    eventId: ack.eventId,
    expenseId: ack.expenseId,
    versionNo: ack.versionNo,
  };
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
    write: () =>
      appendNewExpense({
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

/**
 * Sends the version the editor started from. A newer stored version refuses the edit instead of rebasing it,
 * unless this device sent that version and never got its answer.
 */
export function editExpense(intent: EditIntent, beforeSend?: BeforeSend): Promise<ExpenseMutationAck> {
  return confirmedExpenseWrite({
    groupId: intent.groupId,
    kind: "expense_edited",
    write: () => appendExpenseEdit(intent, beforeSend),
  });
}

export function deleteExpense(intent: DeleteIntent): Promise<ExpenseMutationAck> {
  return confirmedExpenseWrite({
    groupId: intent.groupId,
    kind: "expense_deleted",
    write: () => appendExpenseDeletion(intent),
  });
}

export function restoreExpense(intent: RestoreIntent): Promise<ExpenseMutationAck> {
  return confirmedExpenseWrite({
    groupId: intent.groupId,
    kind: "expense_restored",
    write: () => appendExpenseRestore(intent),
  });
}

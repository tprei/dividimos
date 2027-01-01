import type { SentEdit } from "@/expenses/domain/expense-draft";
import { accountOrThrow, freshState } from "@/ledger/application/append-fact";
import { contentsFor } from "@/ledger/application/ready-ledger";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeContent, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import type { ExpenseAppendAck } from "@/ledger/infrastructure/append-wire";

/** The stored version that already holds this edit by this person, if the bill's last one does. */
export async function savedEditIn(
  state: GroupLedgerState,
  expenseId: string,
  { header, payload }: SentEdit,
): Promise<ExpenseAppendAck | null> {
  const entry = state.expenses.get(expenseId);
  const current = entry?.current;
  if (!entry || !current || current.lifecycle !== "active" || current.authorId !== accountOrThrow().userId) return null;
  const { lastVersionNo } = entry;
  const built = buildFactPayloads({
    header,
    payload,
    assignmentRoomId: current.money.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  if (!built.ok || encodeMoneyV1(built.value.money) !== current.moneyJson) return null;
  const contents = await contentsFor(state.groupId, [{ expenseId, versionNo: lastVersionNo }]);
  const stored = contents.get(expenseId)?.get(lastVersionNo);
  if (stored === undefined || encodeContent(stored) !== encodeContent(built.value.content)) return null;
  const occupant = entry.versions.find((version) => version.versionNo === lastVersionNo);
  if (occupant === undefined) return null;
  return { expenseId, versionNo: lastVersionNo, ledgerVersion: occupant.seq, eventId: null };
}

/** The number of the version an unanswered edit became. Null when it never arrived. */
export async function findSavedEdit({
  groupId,
  expenseId,
  afterVersionNo,
  sent,
}: {
  groupId: string;
  expenseId: string;
  afterVersionNo: number;
  sent: SentEdit;
}): Promise<number | null> {
  const { state } = await freshState(groupId);
  const saved = await savedEditIn(state, expenseId, sent);
  return saved !== null && saved.versionNo > afterVersionNo ? saved.versionNo : null;
}

import type { SentEdit, SentVersion } from "@/expenses/domain/expense-draft";
import { accountOrThrow, freshState } from "@/ledger/application/append-fact";
import { contentsFor } from "@/ledger/application/ready-ledger";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeContent, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import type { ExpenseAppendAck } from "@/ledger/infrastructure/append-wire";
import { toPgBytea } from "@/shared/kernel/bytes";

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

export type SentOutcome =
  | { kind: "landed"; versionNo: number; edit: SentEdit }
  /** None of them is stored, and another version took the place they were sent for. */
  | { kind: "superseded" }
  | { kind: "missing" };

/**
 * What became of the versions whose answers never came. Only their hashes tell: a version with the same contents may
 * be another write, made after other payments.
 */
export async function findSavedEdit({
  groupId,
  expenseId,
  afterVersionNo,
  sent,
}: {
  groupId: string;
  expenseId: string;
  afterVersionNo: number;
  sent: readonly SentVersion[];
}): Promise<SentOutcome> {
  const { state } = await freshState(groupId);
  const entry = state.expenses.get(expenseId);
  const since = entry?.versions.filter(({ versionNo }) => versionNo > afterVersionNo) ?? [];
  for (const { versionNo, versionHash, reason } of [...since].reverse()) {
    if (reason !== null || versionHash === undefined) continue;
    const hash = toPgBytea(versionHash);
    const landed = sent.find((version) => version.versionHash === hash);
    if (landed) return { kind: "landed", versionNo, edit: { header: landed.header, payload: landed.payload } };
  }
  return since.length > 0 && entry?.current?.lifecycle === "active" ? { kind: "superseded" } : { kind: "missing" };
}

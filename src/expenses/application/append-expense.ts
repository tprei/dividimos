import { equalBytes, utf8 } from "@/shared/kernel/bytes";
import { hmacSha256 } from "@/keys/infrastructure/hash";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { sealExpenseVersion, type SealedExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import type { ExpenseContent, DecryptedExpenseVersion, MoneyV1 } from "@/ledger/domain/facts";
import { checkNewExpenseVersion } from "@/ledger/domain/new-fact-rules";
import { rpc } from "@/shared/backend/rpc";
import { showPendingFacts } from "@/groups/application/read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import {
  decodeExpenseAppendAck,
  expenseVersionArgs,
  type ExpenseAppendAck,
  type ExpenseVersionArgs,
} from "@/ledger/infrastructure/append-wire";
import { loadLedgerThrough } from "@/ledger/application/load-ledger";
import {
  accountOrThrow,
  appendStaged,
  assertConfirmed,
  assertValid,
  confirmAcknowledgedWrite,
  freshState,
  withLedgerWrite,
} from "@/ledger/application/append-fact";
import type { PreparedCorrections } from "@/ledger/application/prepare-corrections";
import type { AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import {
  dispatchRoomExpenseVersion,
  sealRoomExpenseVersion,
  type RoomExpenseDispatch,
} from "@/expenses/application/room-expense-version";
import { currentSession, type Session } from "@/shared/backend/session";

export const RECEIPT_ACCESS_KEY = /^[0-9]{44}$/;

export function confirmExpenseVersion(sealed: SealedExpenseVersion, ack: ExpenseAppendAck): Promise<ExpenseAppendAck> {
  return confirmAcknowledgedWrite(currentSession(), async () => {
    if (ack.expenseId !== sealed.expenseId || ack.versionNo !== sealed.versionNo)
      throw new RequestError("invalid_wire");
    const { state } = await loadLedgerThrough(sealed.groupId, ack.ledgerVersion);
    const record = state.expenses
      .get(ack.expenseId)
      ?.versions.find(
        (version) =>
          version.versionNo === ack.versionNo &&
          version.seq === ack.ledgerVersion &&
          version.authorId === sealed.authorId,
      );
    if (
      ack.versionNo !== 1 &&
      (record?.versionHash === undefined || !equalBytes(record.versionHash, sealed.versionHash))
    ) {
      throw new RequestError("invalid_wire");
    }
    assertConfirmed(record?.reason);
    return ack;
  });
}

function appendExpenseVersion(input: {
  session: Session;
  state: GroupLedgerState;
  candidate: DecryptedExpenseVersion;
  content: ExpenseContent;
  sealed: SealedExpenseVersion;
  args: ExpenseVersionArgs;
}): Promise<ExpenseAppendAck> {
  input.session.assertCurrent();
  return appendStaged({
    show: showPendingFacts,
    session: input.session,
    groupId: input.sealed.groupId,
    fact: input.candidate,
    content: input.content,
    append: async () => {
      const ack = await sendExpenseDispatch(await prepareExpenseDispatch(input));
      input.session.assertCurrent();
      return confirmExpenseVersion(input.sealed, ack);
    },
  });
}

/**
 * An expense id this author already created is a retry the server acks with
 * the original append, so the fold as it stands now must not refuse it.
 */
function assertNewOrRetried(state: GroupLedgerState, candidate: DecryptedExpenseVersion): void {
  const prior = state.expenses.get(candidate.expenseId);
  if (prior === undefined) {
    assertValid(checkNewExpenseVersion(state, candidate));
    return;
  }
  const original = prior.versions.find(({ versionNo }) => versionNo === 1);
  if (original?.authorId !== candidate.authorId) throw new RequestError("invalid_argument");
}

function userIdsOf(money: MoneyV1): string[] {
  const ids: string[] = [];
  for (const participant of money.participants) {
    if (participant.kind === "user") ids.push(participant.userId);
  }
  return ids.sort();
}

function guestIdsOf(money: MoneyV1): string[] {
  const ids: string[] = [];
  for (const participant of money.participants) {
    if (participant.kind === "guest") ids.push(participant.guestId);
  }
  return ids;
}

export function expenseVersionCandidate(input: {
  state: GroupLedgerState;
  groupId: string;
  expenseId: string;
  versionNo: number;
  authorId: string;
  authorGeneration: number;
  epoch: number;
  lifecycle: "active" | "deleted";
  money: MoneyV1;
  moneyJson: string;
}): DecryptedExpenseVersion {
  // The candidate seq is the local fold position used for validation only;
  // the server assigns the real seq at append time.
  return {
    kind: "expense_version",
    seq: input.state.lastSeq + 1,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo: input.versionNo,
    authorId: input.authorId,
    authorGeneration: input.authorGeneration,
    epoch: input.epoch,
    schemaVersion: 1,
    lifecycle: input.lifecycle,
    participantUserIds: userIdsOf(input.money),
    guestIds: guestIdsOf(input.money).sort(),
    money: input.money,
    moneyJson: input.moneyJson,
    signatureValid: true,
    createdAt: new Date().toISOString(),
  };
}

export function expenseVersionMetadata(candidate: DecryptedExpenseVersion) {
  return {
    kind: candidate.kind,
    seq: candidate.seq,
    groupId: candidate.groupId,
    expenseId: candidate.expenseId,
    versionNo: candidate.versionNo,
    authorId: candidate.authorId,
    authorGeneration: candidate.authorGeneration,
    epoch: candidate.epoch,
    schemaVersion: candidate.schemaVersion,
    lifecycle: candidate.lifecycle,
    participantUserIds: candidate.participantUserIds,
    guestIds: candidate.guestIds,
    createdAt: candidate.createdAt,
  };
}

export function appendNewExpense(input: AppendNewExpenseInput): Promise<ExpenseAppendAck> {
  return withLedgerWrite(input.groupId, (session) => appendNewExpenseOnce(input, session));
}

async function appendNewExpenseOnce(input: AppendNewExpenseInput, session: Session): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  if (input.receiptAccessKey !== null && !RECEIPT_ACCESS_KEY.test(input.receiptAccessKey)) {
    throw new RequestError("invalid_argument");
  }
  const ledger = await freshState(input.groupId);
  const built = buildFactPayloads({
    header: input.header,
    payload: input.payload,
    assignmentRoomId: input.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  session.assertCurrent();
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  const { epoch, key } = await currentEpochKey(input.groupId);

  const candidate = expenseVersionCandidate({
    state: ledger.state,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo: 1,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    lifecycle: "active",
    money: built.value.money,
    moneyJson: encodeMoneyV1(built.value.money),
  });
  assertNewOrRetried(ledger.state, candidate);

  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money: built.value.money,
    content: built.value.content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash: new Uint8Array(32),
  });

  const receiptDigest =
    input.receiptAccessKey === null
      ? undefined
      : await hmacSha256(account.receiptDigestKey, utf8(input.receiptAccessKey));

  return appendExpenseVersion({
    session,
    state: ledger.state,
    candidate,
    content: built.value.content,
    sealed,
    args: expenseVersionArgs(sealed, {
      clientId: input.clientId,
      receiptDigest,
    }),
  });
}

/**
 * What goes to the server: a version, the room it belongs to and, in the same transaction, the payments corrected and the
 * bill of the money given back.
 */
export interface ExpenseDispatch {
  args: ExpenseVersionArgs;
  room: RoomExpenseDispatch | null;
  corrections: PreparedCorrections["args"] | null;
  refundBill: ExpenseVersionArgs | null;
}

export async function prepareExpenseDispatch(input: {
  session: Session;
  state: GroupLedgerState;
  candidate: DecryptedExpenseVersion;
  content: ExpenseContent;
  args: ExpenseVersionArgs;
  corrections?: PreparedCorrections["args"];
  refundBill?: ExpenseVersionArgs | null;
}): Promise<ExpenseDispatch> {
  const { args, corrections = null, refundBill = null } = input;
  const money = input.candidate.money;
  const roomId = money?.assignmentRoomId;
  if (roomId && money && input.candidate.versionNo > 1) {
    const room = await sealRoomExpenseVersion.call({
      roomId,
      args,
      money,
      content: input.content,
      guestClaims: input.state.guestClaims,
      session: input.session,
    });
    return { args, room, corrections, refundBill };
  }
  return { args, room: null, corrections, refundBill };
}

export function sendExpenseDispatch(dispatch: ExpenseDispatch): Promise<ExpenseAppendAck> {
  const { args, room, corrections, refundBill } = dispatch;
  if (corrections !== null && refundBill !== null) {
    return rpc(
      "append_refunded_expense_version",
      { ...room, ...corrections, p_refund_bill: refundBill, p_version: args },
      decodeExpenseAppendAck,
    );
  }
  if (corrections !== null) {
    return rpc(
      "append_corrected_expense_version",
      { ...room, ...corrections, p_version: args },
      decodeExpenseAppendAck,
    );
  }
  return room === null
    ? rpc("append_expense_version", args, decodeExpenseAppendAck)
    : dispatchRoomExpenseVersion({ ...room, p_version: args });
}

import { equalBytes, utf8 } from "@/lib/e2ee/bytes";
import { hmacSha256 } from "@/lib/e2ee/hash";
import { MAX_EXPENSE_CENTS } from "@/lib/expense-money";
import { buildFactPayloads } from "@/lib/ledger/facts/build";
import { decodeMoneyV1, encodeMoneyV1 } from "@/lib/ledger/facts/codec";
import {
  sealExpenseVersion,
  sealSettlement,
  sealSettlementVoid,
  type SealedExpenseVersion,
} from "@/lib/ledger/facts/envelope";
import type {
  ExpenseCurrentVersion,
  GroupLedgerState,
  SettlementFoldEntry,
} from "@/lib/ledger/facts/fold";
import type {
  ContentV1,
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
  SettlementMoneyV1,
} from "@/lib/ledger/facts/types";
import {
  validateExpenseVersion,
  validateSettlement,
  validateSettlementVoid,
  type FactInvalidReason,
  type FactValidation,
} from "@/lib/ledger/facts/validate";
import type { ExpenseHeader, ExpensePayload } from "@/types/ledger";
import { getAuthGeneration, rpc } from "@/lib/sync/client";
import { LedgerError, type LedgerErrorCode } from "@/lib/sync/errors";
import { publishLedgerOverlay } from "@/lib/sync/encrypted-ledger-refresh";
import {
  loadContents,
  loadExpenseEnvelopes,
  type CachedGroupLedger,
} from "@/lib/sync/ledger-cache";
import {
  decodeExpenseAppendAck,
  decodeSettlementAppendAck,
  decodeSettlementVoidAck,
  expenseVersionArgs,
  settlementArgs,
  settlementVoidArgs,
  type ExpenseAppendAck,
  type ExpenseVersionArgs,
  type SettlementAppendAck,
  type SettlementVoidAck,
} from "@/lib/sync/ledger-append-args";
import { stageLedgerFact } from "@/lib/sync/ledger-optimistic";
import {
  loadExpenseHistory,
  syncGroupLedger,
  syncGroupLedgerThrough,
} from "@/lib/sync/ledger-read";
import { currentEpochKey, withCurrentEpoch } from "@/lib/sync/keys";
import { prepareRoomExpenseVersion } from "@/lib/sync/room-ledger-version";
import { useKeyStore } from "@/stores/key-store";

export type AppendNewExpenseInput = {
  groupId: string;
  expenseId: string;
  clientId: string;
  header: ExpenseHeader;
  payload: ExpensePayload;
  assignmentRoomId: string | null;
  receiptAccessKey: string | null;
};

export type AppendExpenseEditInput = {
  expenseId: string;
  groupId: string;
  expectedVersionNo: number;
  header: ExpenseHeader;
  payload: ExpensePayload;
};

export type AppendExpenseDeletionInput = {
  expenseId: string;
  groupId: string;
};

export type AppendExpenseRestoreInput = {
  expenseId: string;
  groupId: string;
};

export type AppendSettlementInput = {
  groupId: string;
  settlementId: string;
  operationId: string;
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  amountCents: number;
  allowOverpay: boolean;
};

export type AppendSettlementVoidInput = {
  groupId: string;
  settlementId: string;
};

async function freshState(groupId: string): Promise<CachedGroupLedger> {
  const ledger = await syncGroupLedger(groupId);
  if (ledger.blockedAtSeq !== null) throw new LedgerError("group_locked");
  return ledger;
}

export const RECEIPT_ACCESS_KEY = /^[0-9]{44}$/;

function assertConfirmed(reason: FactInvalidReason | null | undefined): void {
  if (reason === undefined) throw new LedgerError("invalid_wire", { cause: "Acknowledged fact is missing from the verified fold" });
  if (reason !== null) throw new LedgerError("fact_rejected", { cause: reason });
}

export async function confirmExpenseVersion(sealed: SealedExpenseVersion, ack: ExpenseAppendAck): Promise<ExpenseAppendAck> {
  if (ack.expenseId !== sealed.expenseId || ack.versionNo !== sealed.versionNo) throw new LedgerError("invalid_wire");
  const { state } = await syncGroupLedgerThrough(sealed.groupId, ack.ledgerVersion);
  const record = state.expenses.get(ack.expenseId)?.versions.find(
    (version) => version.versionNo === ack.versionNo && version.seq === ack.ledgerVersion && version.authorId === sealed.authorId,
  );
  if (ack.versionNo !== 1 && (record?.versionHash === undefined || !equalBytes(record.versionHash, sealed.versionHash))) {
    throw new LedgerError("invalid_wire");
  }
  assertConfirmed(record?.reason);
  return ack;
}

function showOverlay(groupId: string, auth: number): void {
  // The overlay only previews; the read after every write publishes what the server kept.
  publishLedgerOverlay(groupId, auth).catch(() => undefined);
}

/**
 * Shows the sealed fact over the confirmed fold while it is appended and
 * confirmed. A refused or unconfirmed fact leaves the store at once; a
 * confirmed one stays shown until the next read publishes the real fold.
 */
async function appendStaged<T>(input: {
  auth: number;
  groupId: string;
  fact: DecryptedFact;
  content?: ContentV1;
  append: () => Promise<T>;
}): Promise<T> {
  const unstage = stageLedgerFact(input.groupId, input.fact, input.content);
  showOverlay(input.groupId, input.auth);
  try {
    const confirmed = await input.append();
    unstage();
    return confirmed;
  } catch (error) {
    unstage();
    showOverlay(input.groupId, input.auth);
    throw error;
  }
}

function appendExpenseVersion(input: {
  auth: number;
  candidate: DecryptedExpenseVersion;
  content: ContentV1;
  sealed: SealedExpenseVersion;
  args: ExpenseVersionArgs;
}): Promise<ExpenseAppendAck> {
  assertWriteSession(input.auth);
  return appendStaged({
    auth: input.auth,
    groupId: input.sealed.groupId,
    fact: input.candidate,
    content: input.content,
    append: async () => {
      const money = input.candidate.money;
      const roomId = money?.assignmentRoomId;
      const ack = roomId && money && input.candidate.versionNo > 1
        ? await prepareRoomExpenseVersion({ roomId, args: input.args, money, content: input.content, auth: input.auth })
        : await rpc("append_expense_version", input.args, decodeExpenseAppendAck);
      assertWriteSession(input.auth);
      return confirmExpenseVersion(input.sealed, ack);
    },
  });
}

function assertWriteSession(auth: number): void {
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
}

function withLedgerWrite<T>(groupId: string, write: (auth: number) => Promise<T>): Promise<T> {
  const auth = getAuthGeneration();
  return withCurrentEpoch(groupId, async () => {
    assertWriteSession(auth);
    try {
      const ack = await write(auth);
      assertWriteSession(auth);
      return ack;
    } catch (error) {
      assertWriteSession(auth);
      throw error;
    }
  });
}

function accountOrThrow() {
  const account = useKeyStore.getState().account;
  if (account === null) throw new LedgerError("unauthenticated");
  return account;
}

const PREFLIGHT_CODES: Partial<Record<FactInvalidReason, LedgerErrorCode>> = {
  duplicate_version: "stale_version",
  departed_member_net_change: "former_member_balance",
  settlement_overpay: "amount_exceeds_debt",
  author_not_participant: "creator_not_participant",
  editor_not_allowed: "not_expense_party",
  assignment_room_editor: "not_expense_party",
  settlement_author_not_party: "not_party",
  guest_settlement_author: "not_party",
  void_author_not_party: "not_party",
  author_not_accepted: "not_a_member",
  void_author_not_accepted: "not_a_member",
  participant_not_member: "participant_not_member",
  restore_participant_not_accepted: "participant_not_member",
  settlement_participant_not_member: "counterparty_not_member",
  expense_deleted: "expense_deleted",
  settlement_already_voided: "settlement_voided",
  settlement_unknown: "settlement_not_found",
  settlement_guest_claimed: "guest_claimed",
};

function assertValid(verdict: FactValidation): void {
  if (!verdict.ok) throw new LedgerError(PREFLIGHT_CODES[verdict.reason] ?? "invalid_payload", { cause: verdict.reason });
}

/**
 * An expense id this author already created is a retry the server acks with
 * the original append, so the fold as it stands now must not refuse it.
 */
function assertNewOrRetried(state: GroupLedgerState, candidate: DecryptedExpenseVersion): void {
  const prior = state.expenses.get(candidate.expenseId);
  if (prior === undefined) {
    assertValid(validateExpenseVersion(state, candidate));
    return;
  }
  const original = prior.versions.find(({ versionNo }) => versionNo === 1);
  if (original?.authorId !== candidate.authorId) throw new LedgerError("invalid_argument");
}

function samePayment(record: SettlementFoldEntry, candidate: DecryptedSettlement): boolean {
  return record.operationId === candidate.operationId && record.authorId === candidate.authorId &&
    record.fromKind === candidate.fromKind && record.fromId === candidate.fromId && record.toUserId === candidate.toUserId;
}

function assertPaymentAmount(record: SettlementFoldEntry, amountCents: number): void {
  if (record.valid && record.amountCents !== amountCents) throw new LedgerError("invalid_argument");
}

/**
 * A payment this author already recorded under the same operation and
 * parties is a retry the server acks with the original append, whatever the
 * fold says about it now.
 */
function assertNewOrRepeatedPayment(
  state: GroupLedgerState,
  candidate: DecryptedSettlement & { money: SettlementMoneyV1 },
): void {
  for (const prior of state.settlements.values()) {
    if (prior.operationId !== candidate.operationId) continue;
    if (!samePayment(prior, candidate)) throw new LedgerError("invalid_argument");
    assertPaymentAmount(prior, candidate.money.amountCents);
    return;
  }
  assertValid(validateSettlement(state, candidate));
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

function currentEntry(state: GroupLedgerState, expenseId: string): { current: ExpenseCurrentVersion; lastVersionNo: number } {
  const entry = state.expenses.get(expenseId);
  if (entry === undefined) throw new LedgerError("expense_not_found");
  if (entry.current === null) {
    throw new LedgerError("invalid_payload", { cause: "expense_not_created" });
  }
  return { current: entry.current, lastVersionNo: entry.lastVersionNo };
}

function carryOverMoney(current: ExpenseCurrentVersion): MoneyV1 {
  const decoded = decodeMoneyV1(current.moneyJson);
  if (!decoded.ok) throw new LedgerError("invalid_payload", { cause: decoded.issue });
  if (encodeMoneyV1(decoded.value) !== current.moneyJson) {
    throw new LedgerError("invalid_payload", { cause: "lifecycle_money_mismatch" });
  }
  return decoded.value;
}

async function carriedContent(input: { groupId: string; expenseId: string; versionNo: number }): Promise<ContentV1> {
  const { groupId, expenseId, versionNo } = input;
  const auth = getAuthGeneration();
  const content = (await loadContents([expenseId])).get(expenseId)?.get(versionNo);
  if (content !== undefined) return content;
  const cachedEnvelope = (await loadExpenseEnvelopes(expenseId)).find((envelope) => envelope.versionNo === versionNo);
  assertWriteSession(auth);
  const history = await loadExpenseHistory(expenseId);
  assertWriteSession(auth);
  const version = history.versions.find((candidate) => candidate.versionNo === versionNo);
  const fromHistory = history.contents.get(versionNo);
  const historyHash = history.contentHashes.get(versionNo);
  if (
    cachedEnvelope === undefined ||
    version === undefined ||
    version.expenseId !== expenseId ||
    version.groupId !== groupId ||
    fromHistory === undefined ||
    historyHash === undefined ||
    !equalBytes(historyHash, cachedEnvelope.contentHash)
  ) {
    throw new LedgerError("invalid_wire", {
      cause: "expense history does not match the cached version",
    });
  }
  return fromHistory;
}

async function lastStoredVersionHash(expenseId: string, lastVersionNo: number): Promise<Uint8Array> {
  const envelopes = await loadExpenseEnvelopes(expenseId);
  const last = envelopes[envelopes.length - 1];
  if (last === undefined || last.versionNo !== lastVersionNo) {
    throw new LedgerError("stale_version", {
      cause: "cached envelopes do not reach the last stored version",
    });
  }
  return last.versionHash;
}

function expenseVersionCandidate(input: {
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

function expenseVersionMetadata(candidate: DecryptedExpenseVersion) {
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
  return withLedgerWrite(input.groupId, (auth) => appendNewExpenseOnce(input, auth));
}

async function appendNewExpenseOnce(input: AppendNewExpenseInput, auth: number): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  if (input.receiptAccessKey !== null && !RECEIPT_ACCESS_KEY.test(input.receiptAccessKey)) {
    throw new LedgerError("invalid_argument");
  }
  const ledger = await freshState(input.groupId);
  const built = buildFactPayloads({
    header: input.header,
    payload: input.payload,
    assignmentRoomId: input.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  assertWriteSession(auth);
  if (!built.ok) throw new LedgerError("invalid_payload", { cause: built.issue });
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
    auth,
    candidate,
    content: built.value.content,
    sealed,
    args: expenseVersionArgs(sealed, {
      clientId: input.clientId,
      receiptDigest,
    }),
  });
}

export function appendExpenseEdit(input: AppendExpenseEditInput): Promise<ExpenseAppendAck> {
  return withLedgerWrite(input.groupId, (auth) => appendExpenseEditOnce(input, auth));
}

async function appendExpenseEditOnce(input: AppendExpenseEditInput, auth: number): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  const { current, lastVersionNo } = currentEntry(ledger.state, input.expenseId);
  if (current.lifecycle === "deleted") throw new LedgerError("expense_deleted");
  if (lastVersionNo !== input.expectedVersionNo) throw new LedgerError("stale_version");
  const built = buildFactPayloads({
    header: input.header,
    payload: input.payload,
    assignmentRoomId: current.money.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  if (!built.ok) throw new LedgerError("invalid_payload", { cause: built.issue });
  assertWriteSession(auth);
  const { epoch, key } = await currentEpochKey(input.groupId);
  const versionNo = lastVersionNo + 1;

  const candidate = expenseVersionCandidate({
    state: ledger.state,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    lifecycle: "active",
    money: built.value.money,
    moneyJson: encodeMoneyV1(built.value.money),
  });
  assertValid(validateExpenseVersion(ledger.state, candidate));

  const prevHash = await lastStoredVersionHash(input.expenseId, lastVersionNo);
  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money: built.value.money,
    content: built.value.content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash,
  });

  return appendExpenseVersion({
    auth,
    candidate,
    content: built.value.content,
    sealed,
    args: expenseVersionArgs(sealed, {
      expectedVersionNo: input.expectedVersionNo,
    }),
  });
}

async function appendLifecycleVersion(input: {
  groupId: string;
  expenseId: string;
  lifecycle: "active" | "deleted";
}, auth: number): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  const { current, lastVersionNo } = currentEntry(ledger.state, input.expenseId);
  if (input.lifecycle === "active" && current.lifecycle !== "deleted") {
    throw new LedgerError("expense_not_deleted");
  }
  const money = carryOverMoney(current);
  assertWriteSession(auth);
  const { epoch, key } = await currentEpochKey(input.groupId);
  const versionNo = lastVersionNo + 1;

  const candidate = expenseVersionCandidate({
    state: ledger.state,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    lifecycle: input.lifecycle,
    money,
    moneyJson: current.moneyJson,
  });
  assertValid(validateExpenseVersion(ledger.state, candidate));

  assertWriteSession(auth);
  const content = await carriedContent({ groupId: input.groupId, expenseId: input.expenseId, versionNo: current.versionNo });
  const prevHash = await lastStoredVersionHash(input.expenseId, lastVersionNo);
  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money,
    content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash,
  });

  return appendExpenseVersion({
    auth,
    candidate,
    content,
    sealed,
    args: expenseVersionArgs(sealed, {
      expectedVersionNo: lastVersionNo,
    }),
  });
}

export function appendExpenseDeletion(input: AppendExpenseDeletionInput): Promise<ExpenseAppendAck> {
  return withLedgerWrite(input.groupId, (auth) => appendLifecycleVersion({ ...input, lifecycle: "deleted" }, auth));
}

export function appendExpenseRestore(input: AppendExpenseRestoreInput): Promise<ExpenseAppendAck> {
  return withLedgerWrite(input.groupId, (auth) => appendLifecycleVersion({ ...input, lifecycle: "active" }, auth));
}

export async function appendSettlement(input: AppendSettlementInput): Promise<SettlementAppendAck> {
  if (!Number.isInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > MAX_EXPENSE_CENTS) {
    throw new LedgerError("invalid_argument");
  }
  return withLedgerWrite(input.groupId, (auth) => appendSettlementOnce(input, auth));
}

async function appendSettlementOnce(input: AppendSettlementInput, auth: number): Promise<SettlementAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  assertWriteSession(auth);
  const { epoch, key } = await currentEpochKey(input.groupId);
  const money: SettlementMoneyV1 = {
    v: 1,
    amountCents: input.amountCents,
    allowOverpay: input.allowOverpay,
  };
  const candidate = {
    kind: "settlement",
    seq: ledger.state.lastSeq + 1,
    groupId: input.groupId,
    settlementId: input.settlementId,
    operationId: input.operationId,
    fromKind: input.fromKind,
    fromId: input.fromId,
    toUserId: input.toUserId,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    schemaVersion: 1,
    allowOverpay: money.allowOverpay,
    money,
    signatureValid: true,
    createdAt: new Date().toISOString(),
  } satisfies DecryptedSettlement;
  assertNewOrRepeatedPayment(ledger.state, candidate);

  const sealed = await sealSettlement({
    metadata: {
      kind: candidate.kind,
      seq: candidate.seq,
      groupId: candidate.groupId,
      settlementId: candidate.settlementId,
      operationId: candidate.operationId,
      fromKind: candidate.fromKind,
      fromId: candidate.fromId,
      toUserId: candidate.toUserId,
      authorId: candidate.authorId,
      authorGeneration: candidate.authorGeneration,
      epoch: candidate.epoch,
      schemaVersion: candidate.schemaVersion,
      createdAt: candidate.createdAt,
    },
    money,
    epochKey: key,
    signingKey: account.signingKey,
  });

  assertWriteSession(auth);
  return appendStaged({
    auth,
    groupId: input.groupId,
    fact: candidate,
    append: async () => {
      const ack = await rpc("append_settlement", settlementArgs(sealed, money.allowOverpay), decodeSettlementAppendAck);
      assertWriteSession(auth);
      const { state } = await syncGroupLedgerThrough(input.groupId, ack.ledgerVersion);
      const record = state.settlements.get(ack.settlementId);
      if (record === undefined || record.seq !== ack.ledgerVersion || !samePayment(record, candidate)) {
        throw new LedgerError("invalid_wire");
      }
      assertConfirmed(record.reason);
      assertPaymentAmount(record, money.amountCents);
      return ack;
    },
  });
}

export function appendSettlementVoid(input: AppendSettlementVoidInput): Promise<SettlementVoidAck> {
  return withLedgerWrite(input.groupId, (auth) => appendSettlementVoidOnce(input, auth));
}

async function appendSettlementVoidOnce(input: AppendSettlementVoidInput, auth: number): Promise<SettlementVoidAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  const candidate: DecryptedSettlementVoid = {
    kind: "settlement_void",
    seq: ledger.state.lastSeq + 1,
    groupId: input.groupId,
    settlementId: input.settlementId,
    authorId: account.userId,
    authorGeneration: account.generation,
    signatureValid: true,
    createdAt: new Date().toISOString(),
  };
  assertValid(validateSettlementVoid(ledger.state, candidate));

  const sealed = await sealSettlementVoid({
    metadata: {
      kind: candidate.kind,
      seq: candidate.seq,
      groupId: candidate.groupId,
      settlementId: candidate.settlementId,
      authorId: candidate.authorId,
      authorGeneration: candidate.authorGeneration,
      createdAt: candidate.createdAt,
    },
    signingKey: account.signingKey,
  });

  assertWriteSession(auth);
  return appendStaged({
    auth,
    groupId: input.groupId,
    fact: candidate,
    append: async () => {
      const ack = await rpc("append_settlement_void", settlementVoidArgs(sealed), decodeSettlementVoidAck);
      assertWriteSession(auth);
      const { state } = await syncGroupLedgerThrough(input.groupId, ack.ledgerVersion);
      const verdict = state.voidVerdicts.get(ack.ledgerVersion);
      if (verdict?.ok === false) assertConfirmed(verdict.reason);
      const record = state.settlements.get(input.settlementId);
      assertConfirmed(verdict?.ok && record?.voidSeq === ack.ledgerVersion && record.voidedBy === account.userId ? null : undefined);
      return ack;
    },
  });
}

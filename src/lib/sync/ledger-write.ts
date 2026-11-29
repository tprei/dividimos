import { equalBytes, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { hmacSha256 } from "@/lib/e2ee/hash";
import type { Database } from "@/types/database";
import {
  exactKeys,
  fail,
  id,
  int,
  isRecord,
  nullableInt,
  ok,
  type Path,
} from "@/lib/ledger/decode-expense";
import type { ValidationResult } from "@/lib/expense-money";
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
} from "@/lib/ledger/facts/fold";
import type {
  ContentV1,
  DecryptedExpenseVersion,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
  SettlementMoneyV1,
} from "@/lib/ledger/facts/types";
import {
  validateExpenseVersion,
  validateSettlement,
  validateSettlementVoid,
  type FactValidation,
} from "@/lib/ledger/facts/validate";
import type { ExpenseHeader, ExpensePayload, WireIssue } from "@/types/ledger";
import { rpc } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import {
  loadContents,
  loadExpenseEnvelopes,
  type CachedGroupLedger,
} from "@/lib/sync/ledger-cache";
import {
  loadExpenseHistory,
  syncGroupLedger,
  syncGroupLedgerThrough,
} from "@/lib/sync/ledger-read";
import { currentEpochKey, withCurrentEpoch } from "@/lib/sync/keys";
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

export type ExpenseAppendAck = {
  expenseId: string;
  versionNo: number;
  ledgerVersion: number;
  eventId: number | null;
};

export type SettlementAppendAck = {
  settlementId: string;
  ledgerVersion: number;
  eventId: number | null;
};

export type SettlementVoidAck = {
  ledgerVersion: number;
  eventId: number | null;
};

const EXPENSE_ACK_KEYS = ["expenseId", "versionNo", "ledgerVersion", "eventId"] as const;
const SETTLEMENT_ACK_KEYS = ["settlementId", "ledgerVersion", "eventId"] as const;
const SETTLEMENT_VOID_ACK_KEYS = ["ledgerVersion", "eventId"] as const;

export function decodeExpenseAppendAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpenseAppendAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, EXPENSE_ACK_KEYS, path);
  if (!keys.ok) return keys;
  const expenseId = id(raw.expenseId, [...path, "expenseId"]);
  if (!expenseId.ok) return expenseId;
  const versionNo = int(raw.versionNo, [...path, "versionNo"]);
  if (!versionNo.ok) return versionNo;
  const ledgerVersion = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!ledgerVersion.ok) return ledgerVersion;
  const eventId = nullableInt(raw.eventId, [...path, "eventId"]);
  if (!eventId.ok) return eventId;
  return ok({
    expenseId: expenseId.value,
    versionNo: versionNo.value,
    ledgerVersion: ledgerVersion.value,
    eventId: eventId.value,
  });
}

export function decodeSettlementAppendAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<SettlementAppendAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SETTLEMENT_ACK_KEYS, path);
  if (!keys.ok) return keys;
  const settlementId = id(raw.settlementId, [...path, "settlementId"]);
  if (!settlementId.ok) return settlementId;
  const ledgerVersion = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!ledgerVersion.ok) return ledgerVersion;
  const eventId = nullableInt(raw.eventId, [...path, "eventId"]);
  if (!eventId.ok) return eventId;
  return ok({
    settlementId: settlementId.value,
    ledgerVersion: ledgerVersion.value,
    eventId: eventId.value,
  });
}

export function decodeSettlementVoidAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<SettlementVoidAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SETTLEMENT_VOID_ACK_KEYS, path);
  if (!keys.ok) return keys;
  const ledgerVersion = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!ledgerVersion.ok) return ledgerVersion;
  const eventId = nullableInt(raw.eventId, [...path, "eventId"]);
  if (!eventId.ok) return eventId;
  return ok({ ledgerVersion: ledgerVersion.value, eventId: eventId.value });
}

async function freshState(groupId: string): Promise<CachedGroupLedger> {
  const ledger = await syncGroupLedger(groupId);
  if (ledger.blockedAtSeq !== null) throw new LedgerError("group_locked");
  return ledger;
}

const RECEIPT_ACCESS_KEY = /^[0-9]{44}$/;

async function confirmExpenseVersion(groupId: string, ack: ExpenseAppendAck): Promise<ExpenseAppendAck> {
  const ledger = await syncGroupLedgerThrough(groupId, ack.ledgerVersion);
  const record = ledger.state.expenses.get(ack.expenseId)?.versions.find((v) => v.versionNo === ack.versionNo);
  if (record !== undefined && !record.valid) throw new LedgerError("fact_rejected");
  return ack;
}

async function confirmSettlement(groupId: string, settlementId: string, ledgerVersion: number): Promise<void> {
  const ledger = await syncGroupLedgerThrough(groupId, ledgerVersion);
  const settlement = ledger.state.settlements.get(settlementId);
  if (settlement !== undefined && !settlement.valid) throw new LedgerError("fact_rejected");
}

function accountOrThrow() {
  const account = useKeyStore.getState().account;
  if (account === null) throw new LedgerError("unauthenticated");
  return account;
}

function assertValid(verdict: FactValidation): void {
  if (!verdict.ok) throw new LedgerError("invalid_payload", { cause: verdict.reason });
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

async function carriedContent(expenseId: string, versionNo: number): Promise<ContentV1> {
  const content = (await loadContents([expenseId])).get(expenseId)?.get(versionNo);
  if (content !== undefined) return content;
  const cachedEnvelope = (await loadExpenseEnvelopes(expenseId)).find((envelope) => envelope.versionNo === versionNo);
  const history = await loadExpenseHistory(expenseId);
  const version = history.versions.find((candidate) => candidate.versionNo === versionNo);
  const fromHistory = history.contents.get(versionNo);
  const historyHash = history.contentHashes.get(versionNo);
  if (
    cachedEnvelope === undefined ||
    version === undefined ||
    version.expenseId !== expenseId ||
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
    createdAt: candidate.createdAt,
  };
}

type AppendExpenseVersionArgs = Database["public"]["Functions"]["append_expense_version"]["Args"];

function expenseVersionArgs(
  sealed: SealedExpenseVersion,
  input: {
    groupId: string;
    expenseId: string;
    clientId?: string;
    versionNo: number;
    expectedVersionNo: number | null;
    lifecycle: "active" | "deleted";
    participantUserIds: string[];
    guestIds: string[];
    receiptDigest: Uint8Array | null;
  },
): AppendExpenseVersionArgs {
  const args: AppendExpenseVersionArgs = {
    p_group_id: input.groupId,
    p_expense_id: input.expenseId,
    p_version_no: input.versionNo,
    p_epoch: sealed.epoch,
    p_author_generation: sealed.authorGeneration,
    p_schema_version: sealed.schemaVersion,
    p_lifecycle: input.lifecycle,
    p_participant_user_ids: input.participantUserIds,
    p_money_ct: toPgBytea(sealed.moneyCt),
    p_content_ct: toPgBytea(sealed.contentCt),
    p_prev_hash: toPgBytea(sealed.prevHash),
    p_signature: toPgBytea(sealed.signature),
    p_version_hash: toPgBytea(sealed.versionHash),
    p_guest_ids: input.guestIds,
  };
  if (input.clientId !== undefined) args.p_client_id = input.clientId;
  if (input.expectedVersionNo !== null) args.p_expected_version_no = input.expectedVersionNo;
  if (input.receiptDigest !== null) args.p_receipt_digest = toPgBytea(input.receiptDigest);
  return args;
}

export function appendNewExpense(input: AppendNewExpenseInput): Promise<ExpenseAppendAck> {
  return withCurrentEpoch(input.groupId, () => appendNewExpenseOnce(input));
}

async function appendNewExpenseOnce(input: AppendNewExpenseInput): Promise<ExpenseAppendAck> {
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
  assertValid(validateExpenseVersion(ledger.state, candidate));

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
      ? null
      : await hmacSha256(account.receiptDigestKey, utf8(input.receiptAccessKey));

  const ack = await rpc(
    "append_expense_version",
    expenseVersionArgs(sealed, {
      groupId: input.groupId,
      expenseId: input.expenseId,
      clientId: input.clientId,
      versionNo: 1,
      expectedVersionNo: null,
      lifecycle: "active",
      participantUserIds: candidate.participantUserIds,
      guestIds: guestIdsOf(built.value.money),
      receiptDigest,
    }),
    decodeExpenseAppendAck,
  );

  return confirmExpenseVersion(input.groupId, ack);
}

export function appendExpenseEdit(input: AppendExpenseEditInput): Promise<ExpenseAppendAck> {
  return withCurrentEpoch(input.groupId, () => appendExpenseEditOnce(input));
}

async function appendExpenseEditOnce(input: AppendExpenseEditInput): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  const { current, lastVersionNo } = currentEntry(ledger.state, input.expenseId);
  const built = buildFactPayloads({
    header: input.header,
    payload: input.payload,
    assignmentRoomId: current.money.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  if (!built.ok) throw new LedgerError("invalid_payload", { cause: built.issue });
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

  const ack = await rpc(
    "append_expense_version",
    expenseVersionArgs(sealed, {
      groupId: input.groupId,
      expenseId: input.expenseId,
      versionNo,
      expectedVersionNo: lastVersionNo,
      lifecycle: "active",
      participantUserIds: candidate.participantUserIds,
      guestIds: guestIdsOf(built.value.money),
      receiptDigest: null,
    }),
    decodeExpenseAppendAck,
  );

  return confirmExpenseVersion(input.groupId, ack);
}

async function appendLifecycleVersion(input: {
  groupId: string;
  expenseId: string;
  lifecycle: "active" | "deleted";
}): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  const { current, lastVersionNo } = currentEntry(ledger.state, input.expenseId);
  const money = carryOverMoney(current);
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

  const content = await carriedContent(input.expenseId, current.versionNo);
  const prevHash = await lastStoredVersionHash(input.expenseId, lastVersionNo);
  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money,
    content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash,
  });

  const ack = await rpc(
    "append_expense_version",
    expenseVersionArgs(sealed, {
      groupId: input.groupId,
      expenseId: input.expenseId,
      versionNo,
      expectedVersionNo: lastVersionNo,
      lifecycle: input.lifecycle,
      participantUserIds: candidate.participantUserIds,
      guestIds: guestIdsOf(money),
      receiptDigest: null,
    }),
    decodeExpenseAppendAck,
  );

  return confirmExpenseVersion(input.groupId, ack);
}

export function appendExpenseDeletion(input: AppendExpenseDeletionInput): Promise<ExpenseAppendAck> {
  return withCurrentEpoch(input.groupId, () => appendLifecycleVersion({ ...input, lifecycle: "deleted" }));
}

export function appendExpenseRestore(input: AppendExpenseRestoreInput): Promise<ExpenseAppendAck> {
  return withCurrentEpoch(input.groupId, () => appendLifecycleVersion({ ...input, lifecycle: "active" }));
}

export function appendSettlement(input: AppendSettlementInput): Promise<SettlementAppendAck> {
  return withCurrentEpoch(input.groupId, () => appendSettlementOnce(input));
}

async function appendSettlementOnce(input: AppendSettlementInput): Promise<SettlementAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  const { epoch, key } = await currentEpochKey(input.groupId);
  const money: SettlementMoneyV1 = {
    v: 1,
    amountCents: input.amountCents,
    allowOverpay: input.allowOverpay,
  };
  const candidate: DecryptedSettlement = {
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
    money,
    signatureValid: true,
    createdAt: new Date().toISOString(),
  };
  assertValid(validateSettlement(ledger.state, candidate));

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

  const ack = await rpc(
    "append_settlement",
    {
      p_group_id: input.groupId,
      p_settlement_id: input.settlementId,
      p_operation_id: input.operationId,
      p_from_kind: input.fromKind,
      p_from_id: input.fromId,
      p_to_user_id: input.toUserId,
      p_epoch: epoch,
      p_author_generation: account.generation,
      p_schema_version: 1,
      p_money_ct: toPgBytea(sealed.moneyCt),
      p_signature: toPgBytea(sealed.signature),
    },
    decodeSettlementAppendAck,
  );

  await confirmSettlement(input.groupId, input.settlementId, ack.ledgerVersion);
  return ack;
}

export function appendSettlementVoid(input: AppendSettlementVoidInput): Promise<SettlementVoidAck> {
  return withCurrentEpoch(input.groupId, () => appendSettlementVoidOnce(input));
}

async function appendSettlementVoidOnce(input: AppendSettlementVoidInput): Promise<SettlementVoidAck> {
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

  const ack = await rpc(
    "append_settlement_void",
    {
      p_settlement_id: input.settlementId,
      p_author_generation: account.generation,
      p_signature: toPgBytea(sealed.signature),
    },
    decodeSettlementVoidAck,
  );

  await syncGroupLedgerThrough(input.groupId, ack.ledgerVersion);
  return ack;
}

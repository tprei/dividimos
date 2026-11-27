import { fromPgBytea } from "@/lib/e2ee/bytes";
import {
  arrayOf,
  bool,
  exactKeys,
  fail,
  id,
  int,
  isRecord,
  nullablePgBytea,
  nullableStr,
  ok,
  oneOf,
  pgBytea,
  str,
  type Path,
} from "@/lib/ledger/decode-expense";
import {
  expenseVersionHash,
  type ExpenseEnvelope,
  type StoredSettlementEnvelope,
  type SettlementVoidEnvelope,
} from "@/lib/ledger/facts/envelope";
import type { LedgerExpenseContext, WireIssue } from "@/types/ledger";
import type { ValidationResult } from "@/lib/expense-money";
import type { CachedFact } from "./ledger-cache";

export type WireExpenseVersion = Omit<ExpenseEnvelope, "versionHash">;

export type WireExpenseHistoryRow = WireExpenseVersion & { contentCt: Uint8Array };

export type GroupExpenseContentRow = {
  expenseId: string;
  versionNo: number;
  epoch: number;
  contentCt: Uint8Array;
  createdAt: string;
};

export type MyExpenseContentRow = GroupExpenseContentRow & { groupId: string };

export type DirectoryKeyRow = {
  userId: string;
  generation: number;
  identityPublicKey: string;
  encryptionPublicKey: string;
  endorsement: string | null;
  createdAt: string;
  supersededAt: string | null;
};

/** Expense versions leave the wire without `versionHash`; the rest are done. */
export type LedgerSinceWireFact =
  | { kind: "expense_version"; wire: WireExpenseVersion }
  | Exclude<CachedFact, { kind: "expense_version" }>;

export type LedgerSincePage = {
  facts: LedgerSinceWireFact[];
  ledgerVersion: number;
  hasMore: boolean;
};

const FACT_KINDS = ["expense_version", "settlement", "settlement_void", "membership", "guest_claim"] as const;
const LIFECYCLES = ["active", "deleted"] as const;
const MEMBERSHIP_CHANGES = ["invited", "accepted", "departed"] as const;
const FROM_KINDS = ["user", "guest"] as const;

const EXPENSE_VERSION_FIELDS = [
  "seq",
  "groupId",
  "expenseId",
  "versionNo",
  "authorId",
  "authorGeneration",
  "epoch",
  "schemaVersion",
  "lifecycle",
  "participantUserIds",
  "guestIds",
  "moneyCt",
  "contentHash",
  "prevHash",
  "signature",
  "createdAt",
] as const;

const EXPENSE_VERSION_KEYS = ["kind", ...EXPENSE_VERSION_FIELDS] as const;
const EXPENSE_HISTORY_KEYS = [...EXPENSE_VERSION_FIELDS, "contentCt"] as const;

const SETTLEMENT_KEYS = [
  "kind",
  "seq",
  "groupId",
  "settlementId",
  "operationId",
  "fromKind",
  "fromId",
  "toUserId",
  "authorId",
  "authorGeneration",
  "epoch",
  "schemaVersion",
  "moneyCt",
  "signature",
  "allowOverpay",
  "createdAt",
] as const;

const SETTLEMENT_VOID_KEYS = [
  "kind",
  "seq",
  "groupId",
  "settlementId",
  "authorId",
  "authorGeneration",
  "signature",
  "createdAt",
] as const;

const MEMBERSHIP_KEYS = ["kind", "seq", "groupId", "userId", "change", "createdAt"] as const;

const GUEST_CLAIM_KEYS = ["kind", "seq", "groupId", "guestId", "userId", "createdAt"] as const;

const GROUP_CONTENT_KEYS = ["expenseId", "versionNo", "epoch", "contentCt", "createdAt"] as const;

const MY_CONTENT_KEYS = [...GROUP_CONTENT_KEYS, "groupId"] as const;

const DIRECTORY_KEY_KEYS = [
  "userId",
  "generation",
  "identityPublicKey",
  "encryptionPublicKey",
  "endorsement",
  "createdAt",
  "supersededAt",
] as const;

function bytesField(raw: Record<string, unknown>, key: string, path: Path): ValidationResult<Uint8Array, WireIssue> {
  const encoded = pgBytea(raw[key], [...path, key]);
  return encoded.ok ? ok(fromPgBytea(encoded.value)) : encoded;
}

function intField(raw: Record<string, unknown>, key: string, path: Path): ValidationResult<number, WireIssue> {
  return int(raw[key], [...path, key]);
}

function idField(raw: Record<string, unknown>, key: string, path: Path): ValidationResult<string, WireIssue> {
  return id(raw[key], [...path, key]);
}

function decodeExpenseVersionFields(
  raw: Record<string, unknown>,
  path: Path,
): ValidationResult<WireExpenseVersion, WireIssue> {
  const seq = intField(raw, "seq", path);
  if (!seq.ok) return seq;
  const groupId = idField(raw, "groupId", path);
  if (!groupId.ok) return groupId;
  const expenseId = idField(raw, "expenseId", path);
  if (!expenseId.ok) return expenseId;
  const versionNo = intField(raw, "versionNo", path);
  if (!versionNo.ok) return versionNo;
  const authorId = idField(raw, "authorId", path);
  if (!authorId.ok) return authorId;
  const authorGeneration = intField(raw, "authorGeneration", path);
  if (!authorGeneration.ok) return authorGeneration;
  const epoch = intField(raw, "epoch", path);
  if (!epoch.ok) return epoch;
  const schemaVersion = intField(raw, "schemaVersion", path);
  if (!schemaVersion.ok) return schemaVersion;
  const lifecycle = oneOf(raw.lifecycle, LIFECYCLES, [...path, "lifecycle"]);
  if (!lifecycle.ok) return lifecycle;
  const participantUserIds = arrayOf(raw.participantUserIds, [...path, "participantUserIds"], id);
  if (!participantUserIds.ok) return participantUserIds;
  const guestIds = arrayOf(raw.guestIds, [...path, "guestIds"], id);
  if (!guestIds.ok) return guestIds;
  const moneyCt = bytesField(raw, "moneyCt", path);
  if (!moneyCt.ok) return moneyCt;
  const contentHash = bytesField(raw, "contentHash", path);
  if (!contentHash.ok) return contentHash;
  const prevHash = bytesField(raw, "prevHash", path);
  if (!prevHash.ok) return prevHash;
  const signature = bytesField(raw, "signature", path);
  if (!signature.ok) return signature;
  const createdAt = str(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  return ok({
    kind: "expense_version",
    seq: seq.value,
    groupId: groupId.value,
    expenseId: expenseId.value,
    versionNo: versionNo.value,
    authorId: authorId.value,
    authorGeneration: authorGeneration.value,
    epoch: epoch.value,
    schemaVersion: schemaVersion.value,
    lifecycle: lifecycle.value,
    participantUserIds: participantUserIds.value,
    guestIds: guestIds.value,
    moneyCt: moneyCt.value,
    contentHash: contentHash.value,
    prevHash: prevHash.value,
    signature: signature.value,
    createdAt: createdAt.value,
  });
}

function decodeLedgerFact(raw: unknown, path: Path): ValidationResult<LedgerSinceWireFact, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const kind = oneOf(raw.kind, FACT_KINDS, [...path, "kind"]);
  if (!kind.ok) return kind;
  switch (kind.value) {
    case "expense_version": {
      const keys = exactKeys(raw, EXPENSE_VERSION_KEYS, path);
      if (!keys.ok) return keys;
      const wire = decodeExpenseVersionFields(raw, path);
      return wire.ok ? ok({ kind: "expense_version", wire: wire.value }) : wire;
    }
    case "settlement": {
      const keys = exactKeys(raw, SETTLEMENT_KEYS, path);
      if (!keys.ok) return keys;
      const seq = intField(raw, "seq", path);
      if (!seq.ok) return seq;
      const groupId = idField(raw, "groupId", path);
      if (!groupId.ok) return groupId;
      const settlementId = idField(raw, "settlementId", path);
      if (!settlementId.ok) return settlementId;
      const operationId = idField(raw, "operationId", path);
      if (!operationId.ok) return operationId;
      const fromKind = oneOf(raw.fromKind, FROM_KINDS, [...path, "fromKind"]);
      if (!fromKind.ok) return fromKind;
      const fromId = idField(raw, "fromId", path);
      if (!fromId.ok) return fromId;
      const toUserId = idField(raw, "toUserId", path);
      if (!toUserId.ok) return toUserId;
      const authorId = idField(raw, "authorId", path);
      if (!authorId.ok) return authorId;
      const authorGeneration = intField(raw, "authorGeneration", path);
      if (!authorGeneration.ok) return authorGeneration;
      const epoch = intField(raw, "epoch", path);
      if (!epoch.ok) return epoch;
      const schemaVersion = intField(raw, "schemaVersion", path);
      if (!schemaVersion.ok) return schemaVersion;
      const moneyCt = bytesField(raw, "moneyCt", path);
      if (!moneyCt.ok) return moneyCt;
      const signature = bytesField(raw, "signature", path);
      if (!signature.ok) return signature;
      const allowOverpay = bool(raw.allowOverpay, [...path, "allowOverpay"]);
      if (!allowOverpay.ok) return allowOverpay;
      const createdAt = str(raw.createdAt, [...path, "createdAt"]);
      if (!createdAt.ok) return createdAt;
      const envelope: StoredSettlementEnvelope = {
        kind: "settlement",
        seq: seq.value,
        groupId: groupId.value,
        settlementId: settlementId.value,
        operationId: operationId.value,
        fromKind: fromKind.value,
        fromId: fromId.value,
        toUserId: toUserId.value,
        authorId: authorId.value,
        authorGeneration: authorGeneration.value,
        epoch: epoch.value,
        schemaVersion: schemaVersion.value,
        moneyCt: moneyCt.value,
        signature: signature.value,
        allowOverpay: allowOverpay.value,
        createdAt: createdAt.value,
      };
      return ok({ kind: "settlement", envelope });
    }
    case "settlement_void": {
      const keys = exactKeys(raw, SETTLEMENT_VOID_KEYS, path);
      if (!keys.ok) return keys;
      const seq = intField(raw, "seq", path);
      if (!seq.ok) return seq;
      const groupId = idField(raw, "groupId", path);
      if (!groupId.ok) return groupId;
      const settlementId = idField(raw, "settlementId", path);
      if (!settlementId.ok) return settlementId;
      const authorId = idField(raw, "authorId", path);
      if (!authorId.ok) return authorId;
      const authorGeneration = intField(raw, "authorGeneration", path);
      if (!authorGeneration.ok) return authorGeneration;
      const signature = bytesField(raw, "signature", path);
      if (!signature.ok) return signature;
      const createdAt = str(raw.createdAt, [...path, "createdAt"]);
      if (!createdAt.ok) return createdAt;
      const envelope: SettlementVoidEnvelope = {
        kind: "settlement_void",
        seq: seq.value,
        groupId: groupId.value,
        settlementId: settlementId.value,
        authorId: authorId.value,
        authorGeneration: authorGeneration.value,
        signature: signature.value,
        createdAt: createdAt.value,
      };
      return ok({ kind: "settlement_void", envelope });
    }
    case "membership": {
      const keys = exactKeys(raw, MEMBERSHIP_KEYS, path);
      if (!keys.ok) return keys;
      const seq = intField(raw, "seq", path);
      if (!seq.ok) return seq;
      const groupId = idField(raw, "groupId", path);
      if (!groupId.ok) return groupId;
      const userId = idField(raw, "userId", path);
      if (!userId.ok) return userId;
      const change = oneOf(raw.change, MEMBERSHIP_CHANGES, [...path, "change"]);
      if (!change.ok) return change;
      const createdAt = str(raw.createdAt, [...path, "createdAt"]);
      if (!createdAt.ok) return createdAt;
      return ok({
        kind: "membership",
        seq: seq.value,
        groupId: groupId.value,
        userId: userId.value,
        change: change.value,
        createdAt: createdAt.value,
      });
    }
    case "guest_claim": {
      const keys = exactKeys(raw, GUEST_CLAIM_KEYS, path);
      if (!keys.ok) return keys;
      const seq = intField(raw, "seq", path);
      if (!seq.ok) return seq;
      const groupId = idField(raw, "groupId", path);
      if (!groupId.ok) return groupId;
      const guestId = idField(raw, "guestId", path);
      if (!guestId.ok) return guestId;
      const userId = idField(raw, "userId", path);
      if (!userId.ok) return userId;
      const createdAt = str(raw.createdAt, [...path, "createdAt"]);
      if (!createdAt.ok) return createdAt;
      return ok({
        kind: "guest_claim",
        seq: seq.value,
        groupId: groupId.value,
        guestId: guestId.value,
        userId: userId.value,
        createdAt: createdAt.value,
      });
    }
  }
}

export function decodeLedgerSince(raw: unknown, path: Path = []): ValidationResult<LedgerSincePage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["facts", "ledgerVersion", "hasMore"], path);
  if (!keys.ok) return keys;
  const facts = arrayOf(raw.facts, [...path, "facts"], decodeLedgerFact);
  if (!facts.ok) return facts;
  const ledgerVersion = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!ledgerVersion.ok) return ledgerVersion;
  const hasMore = bool(raw.hasMore, [...path, "hasMore"]);
  if (!hasMore.ok) return hasMore;
  return ok({ facts: facts.value, ledgerVersion: ledgerVersion.value, hasMore: hasMore.value });
}

function decodeContentRowFields(
  raw: Record<string, unknown>,
  path: Path,
): ValidationResult<GroupExpenseContentRow, WireIssue> {
  const expenseId = idField(raw, "expenseId", path);
  if (!expenseId.ok) return expenseId;
  const versionNo = intField(raw, "versionNo", path);
  if (!versionNo.ok) return versionNo;
  const epoch = intField(raw, "epoch", path);
  if (!epoch.ok) return epoch;
  const contentCt = bytesField(raw, "contentCt", path);
  if (!contentCt.ok) return contentCt;
  const createdAt = str(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  return ok({
    expenseId: expenseId.value,
    versionNo: versionNo.value,
    epoch: epoch.value,
    contentCt: contentCt.value,
    createdAt: createdAt.value,
  });
}

function decodeGroupContentRow(raw: unknown, path: Path): ValidationResult<GroupExpenseContentRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_CONTENT_KEYS, path);
  if (!keys.ok) return keys;
  return decodeContentRowFields(raw, path);
}

function decodeMyContentRow(raw: unknown, path: Path): ValidationResult<MyExpenseContentRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, MY_CONTENT_KEYS, path);
  if (!keys.ok) return keys;
  const row = decodeContentRowFields(raw, path);
  if (!row.ok) return row;
  const groupId = idField(raw, "groupId", path);
  if (!groupId.ok) return groupId;
  return ok({ ...row.value, groupId: groupId.value });
}

export function decodeGroupExpenseContents(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupExpenseContentRow[], WireIssue> {
  return arrayOf(raw, path, decodeGroupContentRow);
}

export function decodeMyExpenseContents(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyExpenseContentRow[], WireIssue> {
  return arrayOf(raw, path, decodeMyContentRow);
}

export function decodeLedgerExpenseContext(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerExpenseContext, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["groupId", "assignmentRoom", "claimLinks"], path);
  if (!keys.ok) return keys;
  const groupId = idField(raw, "groupId", path);
  if (!groupId.ok) return groupId;
  let assignmentRoom: LedgerExpenseContext["assignmentRoom"] = null;
  if (raw.assignmentRoom !== null) {
    const room = raw.assignmentRoom;
    const roomPath = [...path, "assignmentRoom"];
    if (!isRecord(room)) return fail(roomPath);
    const roomKeys = exactKeys(room, ["id", "hostUserId"], roomPath);
    if (!roomKeys.ok) return roomKeys;
    const roomId = idField(room, "id", roomPath);
    if (!roomId.ok) return roomId;
    const hostUserId = idField(room, "hostUserId", roomPath);
    if (!hostUserId.ok) return hostUserId;
    assignmentRoom = { id: roomId.value, hostUserId: hostUserId.value };
  }
  const claimLinks = arrayOf(raw.claimLinks, [...path, "claimLinks"], (link, linkPath): ValidationResult<
    LedgerExpenseContext["claimLinks"][number], WireIssue
  > => {
    if (!isRecord(link)) return fail(linkPath);
    const linkKeys = exactKeys(link, ["guestId", "generation"], linkPath);
    if (!linkKeys.ok) return linkKeys;
    const guestId = idField(link, "guestId", linkPath);
    if (!guestId.ok) return guestId;
    const generation = intField(link, "generation", linkPath);
    if (!generation.ok) return generation;
    return ok({ guestId: guestId.value, generation: generation.value });
  });
  return claimLinks.ok ? ok({ groupId: groupId.value, assignmentRoom, claimLinks: claimLinks.value }) : claimLinks;
}

export function decodeLedgerSettlementGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<{ groupId: string }, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["groupId"], path);
  if (!keys.ok) return keys;
  const groupId = idField(raw, "groupId", path);
  return groupId.ok ? ok({ groupId: groupId.value }) : groupId;
}

export function decodeExpenseHistory(
  raw: unknown,
  path: Path = [],
): ValidationResult<WireExpenseHistoryRow[], WireIssue> {
  return arrayOf(raw, path, (row, rowPath) => {
    if (!isRecord(row)) return fail(rowPath);
    const keys = exactKeys(row, EXPENSE_HISTORY_KEYS, rowPath);
    if (!keys.ok) return keys;
    const wire = decodeExpenseVersionFields(row, rowPath);
    if (!wire.ok) return wire;
    const contentCt = bytesField(row, "contentCt", rowPath);
    if (!contentCt.ok) return contentCt;
    return ok({ ...wire.value, contentCt: contentCt.value });
  });
}

function decodeDirectoryKeyRow(raw: unknown, path: Path): ValidationResult<DirectoryKeyRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, DIRECTORY_KEY_KEYS, path);
  if (!keys.ok) return keys;
  const userId = idField(raw, "userId", path);
  if (!userId.ok) return userId;
  const generation = intField(raw, "generation", path);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  const identityPublicKey = pgBytea(raw.identityPublicKey, [...path, "identityPublicKey"]);
  if (!identityPublicKey.ok) return identityPublicKey;
  const encryptionPublicKey = pgBytea(raw.encryptionPublicKey, [...path, "encryptionPublicKey"]);
  if (!encryptionPublicKey.ok) return encryptionPublicKey;
  const endorsement = nullablePgBytea(raw.endorsement, [...path, "endorsement"]);
  if (!endorsement.ok) return endorsement;
  const createdAt = str(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const supersededAt = nullableStr(raw.supersededAt, [...path, "supersededAt"]);
  if (!supersededAt.ok) return supersededAt;
  return ok({
    userId: userId.value,
    generation: generation.value,
    identityPublicKey: identityPublicKey.value,
    encryptionPublicKey: encryptionPublicKey.value,
    endorsement: endorsement.value,
    createdAt: createdAt.value,
    supersededAt: supersededAt.value,
  });
}

export function decodeDirectoryKeyRows(
  raw: unknown,
  path: Path = [],
): ValidationResult<DirectoryKeyRow[], WireIssue> {
  return arrayOf(raw, path, decodeDirectoryKeyRow);
}

export function decodeRegisteredKeys(
  raw: unknown,
  path: Path = [],
): ValidationResult<{ generation: number; deviceId: string }, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["generation", "deviceId"], path);
  if (!keys.ok) return keys;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  const deviceId = id(raw.deviceId, [...path, "deviceId"]);
  if (!deviceId.ok) return deviceId;
  return ok({ generation: generation.value, deviceId: deviceId.value });
}

const UNSET_VERSION_HASH = new Uint8Array(32);

export async function toExpenseEnvelope(wire: WireExpenseVersion): Promise<ExpenseEnvelope> {
  // versionHash is a pure function of the signed bytes; the placeholder is
  // never observable in the result because expenseVersionHash does not read it.
  const envelope: ExpenseEnvelope = { ...wire, versionHash: UNSET_VERSION_HASH };
  return { ...envelope, versionHash: await expenseVersionHash(envelope) };
}

export async function toCachedFacts(facts: readonly LedgerSinceWireFact[]): Promise<CachedFact[]> {
  return Promise.all(
    facts.map(async (fact) => {
      if (fact.kind !== "expense_version") return fact;
      return { kind: "expense_version" as const, envelope: await toExpenseEnvelope(fact.wire) };
    }),
  );
}

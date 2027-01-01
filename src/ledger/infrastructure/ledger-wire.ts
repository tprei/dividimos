import * as z from "zod/mini";
import {
  decodeWire,
  PgByteaBytes,
  WireBool,
  WireId,
  WireInt,
  WireString,
  type Path,
  type WireIssue,
} from "@/shared/kernel/wire";
import {
  expenseVersionHash,
  type ExpenseEnvelope,
  type SettlementVoidEnvelope,
  type StoredSettlementEnvelope,
} from "@/ledger/infrastructure/fact-envelope";
import type { LedgerExpenseContext } from "@/ledger/domain/expense-record";
import type { ValidationResult } from "@/shared/kernel/result";
import type { CachedFact } from "./ledger-cache";

export type WireExpenseVersion = Omit<ExpenseEnvelope, "versionHash">;

export type WireExpenseHistoryRow = WireExpenseVersion & { contentCt: Uint8Array };

export type GroupExpenseContentRow = z.output<typeof GroupContentRowSchema>;

export type MyExpenseContentRow = z.output<typeof MyContentRowSchema>;

/** Expense versions leave the wire without `versionHash`; the rest are done. */
export type LedgerSinceWireFact =
  { kind: "expense_version"; wire: WireExpenseVersion } | Exclude<CachedFact, { kind: "expense_version" }>;

export type LedgerSincePage = z.output<typeof LedgerSincePageSchema>;

const LIFECYCLES = ["active", "deleted"] as const;
const MEMBERSHIP_CHANGES = ["invited", "accepted", "departed"] as const;
const FROM_KINDS = ["user", "guest"] as const;

const EXPENSE_VERSION_SHAPE = {
  seq: WireInt,
  groupId: WireId,
  expenseId: WireId,
  versionNo: WireInt,
  authorId: WireId,
  authorGeneration: WireInt,
  epoch: WireInt,
  schemaVersion: WireInt,
  lifecycle: z.enum(LIFECYCLES),
  participantUserIds: z.array(WireId),
  guestIds: z.array(WireId),
  moneyCt: PgByteaBytes,
  contentHash: PgByteaBytes,
  prevHash: PgByteaBytes,
  signature: PgByteaBytes,
  createdAt: WireString,
};

const ExpenseVersionFactSchema = z.strictObject({
  kind: z.literal("expense_version"),
  ...EXPENSE_VERSION_SHAPE,
}) satisfies z.ZodMiniType<WireExpenseVersion>;

const SettlementFactSchema = z.strictObject({
  kind: z.literal("settlement"),
  seq: WireInt,
  groupId: WireId,
  settlementId: WireId,
  operationId: WireId,
  fromKind: z.enum(FROM_KINDS),
  fromId: WireId,
  toUserId: WireId,
  authorId: WireId,
  authorGeneration: WireInt,
  epoch: WireInt,
  schemaVersion: WireInt,
  moneyCt: PgByteaBytes,
  signature: PgByteaBytes,
  allowOverpay: WireBool,
  bill: z.nullable(z.strictObject({ ct: PgByteaBytes, signature: PgByteaBytes })),
  createdAt: WireString,
});

const SettlementVoidFactSchema = z.strictObject({
  kind: z.literal("settlement_void"),
  seq: WireInt,
  groupId: WireId,
  settlementId: WireId,
  authorId: WireId,
  authorGeneration: WireInt,
  signature: PgByteaBytes,
  createdAt: WireString,
});

const MembershipFactSchema = z.strictObject({
  kind: z.literal("membership"),
  seq: WireInt,
  groupId: WireId,
  userId: WireId,
  change: z.enum(MEMBERSHIP_CHANGES),
  createdAt: WireString,
});

const GuestClaimFactSchema = z.strictObject({
  kind: z.literal("guest_claim"),
  seq: WireInt,
  groupId: WireId,
  guestId: WireId,
  userId: WireId,
  createdAt: WireString,
});

const RawFactSchema = z.discriminatedUnion("kind", [
  ExpenseVersionFactSchema,
  SettlementFactSchema,
  SettlementVoidFactSchema,
  MembershipFactSchema,
  GuestClaimFactSchema,
]);

function toWireFact(fact: z.output<typeof RawFactSchema>): LedgerSinceWireFact {
  switch (fact.kind) {
    case "expense_version":
      return { kind: "expense_version", wire: fact };
    case "settlement": {
      const envelope: StoredSettlementEnvelope = {
        kind: "settlement",
        seq: fact.seq,
        groupId: fact.groupId,
        settlementId: fact.settlementId,
        operationId: fact.operationId,
        fromKind: fact.fromKind,
        fromId: fact.fromId,
        toUserId: fact.toUserId,
        authorId: fact.authorId,
        authorGeneration: fact.authorGeneration,
        epoch: fact.epoch,
        schemaVersion: fact.schemaVersion,
        moneyCt: fact.moneyCt,
        signature: fact.signature,
        allowOverpay: fact.allowOverpay,
        bill: fact.bill,
        createdAt: fact.createdAt,
      };
      return { kind: "settlement", envelope };
    }
    case "settlement_void": {
      const envelope: SettlementVoidEnvelope = {
        kind: "settlement_void",
        seq: fact.seq,
        groupId: fact.groupId,
        settlementId: fact.settlementId,
        authorId: fact.authorId,
        authorGeneration: fact.authorGeneration,
        signature: fact.signature,
        createdAt: fact.createdAt,
      };
      return { kind: "settlement_void", envelope };
    }
    case "membership":
      return fact;
    case "guest_claim":
      return fact;
  }
}

const FactSchema = z.pipe(RawFactSchema, z.transform(toWireFact)) satisfies z.ZodMiniType<LedgerSinceWireFact>;

/**
 * The facts this app reads, and how it counts them: 3 counts a guest on every bill that lists them. The server refuses
 * an older version for a group where that gives other balances.
 */
export const FACT_VERSION = 3;

export const LedgerSincePageSchema = z.strictObject({
  facts: z.array(FactSchema),
  ledgerVersion: WireInt,
  hasMore: WireBool,
});

const CONTENT_ROW_SHAPE = {
  expenseId: WireId,
  versionNo: WireInt,
  epoch: WireInt,
  contentCt: PgByteaBytes,
  createdAt: WireString,
};

export const GroupContentRowSchema = z.strictObject(CONTENT_ROW_SHAPE);

const MyContentRowSchema = z.strictObject({ ...CONTENT_ROW_SHAPE, groupId: WireId });

const ExpenseContextSchema = z.strictObject({
  groupId: WireId,
  assignmentRoom: z.nullable(z.strictObject({ id: WireId, hostUserId: WireId })),
  claimLinks: z.array(z.strictObject({ guestId: WireId, generation: WireInt })),
}) satisfies z.ZodMiniType<LedgerExpenseContext>;

const SettlementGroupSchema = z.strictObject({ groupId: WireId });

const ExpenseHistoryRowSchema = z.pipe(
  z.strictObject({ ...EXPENSE_VERSION_SHAPE, contentCt: PgByteaBytes }),
  z.transform((row): WireExpenseHistoryRow => ({ kind: "expense_version", ...row })),
) satisfies z.ZodMiniType<WireExpenseHistoryRow>;

export function decodeLedgerSince(raw: unknown, path: Path = []): ValidationResult<LedgerSincePage, WireIssue> {
  return decodeWire(LedgerSincePageSchema, raw, path);
}

export function decodeGroupExpenseContents(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupExpenseContentRow[], WireIssue> {
  return decodeWire(z.array(GroupContentRowSchema), raw, path);
}

export function decodeMyExpenseContents(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyExpenseContentRow[], WireIssue> {
  return decodeWire(z.array(MyContentRowSchema), raw, path);
}

export function decodeLedgerExpenseContext(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerExpenseContext, WireIssue> {
  return decodeWire(ExpenseContextSchema, raw, path);
}

export function decodeLedgerSettlementGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<{ groupId: string }, WireIssue> {
  return decodeWire(SettlementGroupSchema, raw, path);
}

export function decodeExpenseHistory(
  raw: unknown,
  path: Path = [],
): ValidationResult<WireExpenseHistoryRow[], WireIssue> {
  return decodeWire(z.array(ExpenseHistoryRowSchema), raw, path);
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

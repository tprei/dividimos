import { beforeEach, describe, expect, it, vi } from "vitest";
import { importAeadKey, generateSymmetricKeyBytes } from "@/lib/e2ee/aead";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { hmacSha256, randomBytes, sha256 } from "@/lib/e2ee/hash";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import { MAX_EXPENSE_CENTS } from "@/lib/expense-money";
import {
  expenseVersionHash,
  openExpenseContent,
  openExpenseMoney,
  openSettlement,
  verifyExpenseChain,
  verifySettlementVoid,
  type SealedExpenseVersion,
  type StoredSettlementEnvelope,
  type SettlementVoidEnvelope,
} from "@/lib/ledger/facts/envelope";
import { emptyGroupLedgerState, type GroupLedgerState, type SettlementFoldEntry } from "@/lib/ledger/facts/fold";
import type { MoneyV1 } from "@/lib/ledger/facts/types";
import { rpc } from "@/lib/sync/client";
import { publishLedgerOverlay } from "@/lib/sync/encrypted-ledger-refresh";
import { LedgerError } from "@/lib/sync/errors";
import {
  FOLD_VERSION,
  loadContents,
  loadExpenseEnvelopes,
  type CachedGroupLedger,
} from "@/lib/sync/ledger-cache";
import { loadExpenseHistory, syncGroupLedger, syncGroupLedgerThrough } from "@/lib/sync/ledger-read";
import { optimisticLedgerState } from "@/lib/sync/ledger-optimistic";
import { currentEpochKey } from "@/lib/sync/keys";
import {
  appendExpenseDeletion,
  appendExpenseEdit,
  appendExpenseRestore,
  appendNewExpense,
  appendSettlement,
  appendSettlementVoid,
} from "./ledger-write";
import { useKeyStore } from "@/stores/key-store";
import type { ExpenseHeader, ExpensePayload } from "@/types/ledger";

vi.mock("@/lib/sync/client", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: vi.fn(),
  getAuthGeneration: vi.fn(() => 1),
  advanceAuthGeneration: vi.fn(),
}));

vi.mock("@/lib/sync/ledger-cache", () => ({
  FOLD_VERSION: 2,
  saveGroupLedger: vi.fn(),
  loadExpenseEnvelopes: vi.fn(),
  saveContents: vi.fn(),
  loadContents: vi.fn(),
  wipeLedgerCache: vi.fn(),
}));

vi.mock("@/lib/sync/ledger-read", () => ({
  syncGroupLedger: vi.fn(),
  syncGroupLedgerThrough: vi.fn(),
  loadExpenseContents: vi.fn(),
  loadMyExpenseContents: vi.fn(),
  loadExpenseHistory: vi.fn(),
}));

vi.mock("@/lib/sync/keys", () => ({
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));

vi.mock("@/lib/sync/encrypted-ledger-refresh", () => ({
  publishLedgerOverlay: vi.fn(async () => undefined),
}));

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const GROUP = "33333333-3333-4333-8333-333333333333";
const EXPENSE = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const SETTLEMENT = "66666666-6666-4666-8666-666666666666";
const OPERATION = "77777777-7777-4777-8777-777777777777";
const CREATED_AT = "2026-11-02T12:00:00.000Z";

const HEADER: ExpenseHeader = {
  occurredOn: "2026-01-15",
  title: "Almoço",
  merchantName: null,
  expenseType: "single_amount",
  totalCents: 1000,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};

const PAYLOAD: ExpensePayload = {
  items: [],
  participants: [
    { kind: "user", userId: ME },
    { kind: "user", userId: OTHER },
  ],
  shares: [500, 500],
  payers: [{ participantIndex: 0, amountCents: 1000 }],
  itemAssignments: null,
  splitMethod: null,
};

const SORTED_IDS = [ME, OTHER].sort();

type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

function respondWith(handlers: Record<string, () => unknown>): void {
  vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
    const handler = handlers[name];
    if (!handler) throw new LedgerError("unknown", { message: `unexpected rpc: ${String(name)}` });
    const decoded = decode(handler());
    if (!decoded.ok) throw new LedgerError("invalid_wire");
    return decoded.value;
  });
}

const ACKS = {
  append_expense_version: () => ({
    expenseId: EXPENSE,
    versionNo: lastCallArgs().p_version_no,
    ledgerVersion: 7,
    eventId: 41,
  }),
  append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: 42 }),
  append_settlement_void: () => ({ ledgerVersion: 9, eventId: 43 }),
};

let account: UnlockedAccount;
let epochKey: CryptoKey;
let state: GroupLedgerState;

function baseState(): GroupLedgerState {
  const fresh = emptyGroupLedgerState(GROUP);
  fresh.members = new Map([
    [ME, "accepted"],
    [OTHER, "accepted"],
  ]);
  return fresh;
}

function fakeLedger(entry: GroupLedgerState, blockedAtSeq: number | null = null): CachedGroupLedger {
  return { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq: entry.lastSeq, state: entry, blockedAtSeq };
}

function confirmedSettlement(): SettlementFoldEntry {
  return {
    seq: 8, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user",
    fromId: ME, toUserId: OTHER, authorId: ME, amountCents: 500, allowOverpay: false, createdAt: CREATED_AT,
    valid: true, reason: null, voided: false, voidSeq: null, voidedAt: null, voidedBy: null,
  };
}

async function confirmedLedger(_groupId: string, seq: number): Promise<CachedGroupLedger> {
  const folded = baseState();
  folded.lastSeq = seq;
  if (seq === 7) {
    const { p_version_no: versionNo, p_lifecycle: lifecycle, p_version_hash: hash } = lastCallArgs();
    if (typeof versionNo !== "number" || typeof hash !== "string" || (lifecycle !== "active" && lifecycle !== "deleted")) {
      throw new Error("Missing expense slot");
    }
    folded.expenses.set(EXPENSE, {
      creatorId: ME, createdAt: CREATED_AT, v1AssignmentRoomId: null, lastVersionNo: versionNo, current: null,
      invalidLatest: false, unsupported: false,
      versions: [{ seq, versionNo, lifecycle, valid: true, reason: null, authorId: ME, versionHash: fromPgBytea(hash) }],
    });
  } else if (seq === 8) {
    folded.settlements.set(SETTLEMENT, confirmedSettlement());
  } else if (seq === 9) {
    folded.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 9, voidedBy: ME });
    folded.voidVerdicts.set(seq, { ok: true });
  }
  return fakeLedger(folded);
}

function newExpense(): { groupId: string; expenseId: string; clientId: string } {
  return { groupId: GROUP, expenseId: EXPENSE, clientId: CLIENT };
}

function lastCallArgs(): Record<string, unknown> {
  const calls = vi.mocked(rpc).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][1] as Record<string, unknown>;
}

async function expenseEnvelopeFromArgs(
  args: Record<string, unknown>,
  input: { versionNo: number; lifecycle: "active" | "deleted"; participantUserIds: string[] },
): Promise<SealedExpenseVersion> {
  const contentCt = fromPgBytea(args.p_content_ct as string);
  return {
    kind: "expense_version",
    seq: 1,
    groupId: args.p_group_id as string,
    expenseId: args.p_expense_id as string,
    versionNo: input.versionNo,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: input.lifecycle,
    participantUserIds: input.participantUserIds,
    guestIds: Array.isArray(args.p_guest_ids) ? args.p_guest_ids : [],
    createdAt: new Date().toISOString(),
    moneyCt: fromPgBytea(args.p_money_ct as string),
    contentCt,
    contentHash: await sha256(contentCt),
    prevHash: fromPgBytea(args.p_prev_hash as string),
    signature: fromPgBytea(args.p_signature as string),
    versionHash: fromPgBytea(args.p_version_hash as string),
  };
}

function settlementEnvelopeFromArgs(args: Record<string, unknown>): StoredSettlementEnvelope {
  return {
    kind: "settlement",
    seq: 1,
    groupId: args.p_group_id as string,
    settlementId: args.p_settlement_id as string,
    operationId: args.p_operation_id as string,
    fromKind: args.p_from_kind as "user" | "guest",
    fromId: args.p_from_id as string,
    toUserId: args.p_to_user_id as string,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: args.p_allow_overpay === true,
    moneyCt: fromPgBytea(args.p_money_ct as string),
    signature: fromPgBytea(args.p_signature as string),
    createdAt: new Date().toISOString(),
  };
}

async function seedExpenseAtVersion1() {
  await appendNewExpense({ ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null });
  const envelope = await expenseEnvelopeFromArgs(lastCallArgs(), {
    versionNo: 1,
    lifecycle: "active",
    participantUserIds: SORTED_IDS,
  });
  const opened = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
  expect(opened.signatureValid).toBe(true);
  expect(opened.money).not.toBeNull();
  const content = await openExpenseContent(envelope, envelope.contentCt, epochKey);

  state = baseState();
  state.lastSeq = 1;
  state.expenses.set(EXPENSE, {
    creatorId: ME,
    createdAt: CREATED_AT,
    v1AssignmentRoomId: null,
    lastVersionNo: 1,
    versions: [{ seq: 1, versionNo: 1, valid: true, reason: null, lifecycle: "active", authorId: ME }],
    current: {
      versionNo: 1,
      lifecycle: "active",
      authorId: ME,
      createdAt: CREATED_AT,
      money: opened.money as MoneyV1,
      moneyJson: opened.moneyJson as string,
      participantUserIds: SORTED_IDS,
    },
    invalidLatest: false,
    unsupported: false,
  });
  vi.mocked(syncGroupLedger).mockResolvedValue(fakeLedger(state));
  vi.mocked(loadExpenseEnvelopes).mockResolvedValue([envelope]);
  vi.mocked(loadContents).mockResolvedValue(new Map([[EXPENSE, new Map([[1, content]])]]));
  return { envelope, opened, content };
}

describe("ledger-write", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    useKeyStore.getState().reset();

    const identity = await generateIdentityKeyPair();
    const encryption = await generateEncryptionKeyPair();
    account = {
      userId: ME,
      generation: 1,
      identityPublicRaw: identity.publicRaw,
      encryptionPublicRaw: encryption.publicRaw,
      signingKey: await importSigningKey(identity.privatePkcs8),
      decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
      selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
      receiptDigestKey: randomBytes(32),
    };
    useKeyStore.getState().setAccount(account);

    epochKey = await importAeadKey(generateSymmetricKeyBytes());
    vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key: epochKey });

    state = baseState();
    vi.mocked(syncGroupLedger).mockResolvedValue(fakeLedger(state));
    vi.mocked(syncGroupLedgerThrough).mockImplementation(confirmedLedger);
    vi.mocked(loadExpenseEnvelopes).mockResolvedValue([]);
    vi.mocked(loadContents).mockResolvedValue(new Map());
    vi.mocked(loadExpenseHistory).mockRejectedValue(
      new LedgerError("unknown", { message: "unexpected loadExpenseHistory" }),
    );
    respondWith(ACKS);
  });

  it("seals version 1 so it opens back to the same money and verifies with the account key", async () => {
    const ack = await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    expect(ack).toEqual({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 7, eventId: 41 });
    expect(vi.mocked(syncGroupLedgerThrough).mock.calls).toEqual([[GROUP, 7]]);

    const args = lastCallArgs();
    expect(args.p_client_id).toBe(CLIENT);
    expect(args.p_version_no).toBe(1);
    expect(args.p_expected_version_no).toBeUndefined();
    expect(args.p_epoch).toBe(1);
    expect(args.p_author_generation).toBe(1);
    expect(args.p_schema_version).toBe(1);
    expect(args.p_lifecycle).toBe("active");
    expect(args.p_participant_user_ids).toEqual(SORTED_IDS);
    expect(args.p_guest_ids).toEqual([]);
    expect(args.p_prev_hash).toBe(toPgBytea(new Uint8Array(32)));
    expect(args.p_receipt_digest).toBeUndefined();

    const envelope = await expenseEnvelopeFromArgs(args, {
      versionNo: 1,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money).toEqual({
      v: 1,
      expenseType: "single_amount",
      totalCents: 1000,
      participants: [
        { kind: "user", userId: ME },
        { kind: "user", userId: OTHER },
      ],
      shares: [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      assignmentRoomId: null,
    });
    const content = await openExpenseContent(envelope, envelope.contentCt, epochKey);
    expect(content.title).toBe("Almoço");
    expect(await expenseVersionHash(envelope)).toEqual(fromPgBytea(args.p_version_hash as string));
    expect(await verifyExpenseChain([envelope])).toBe(true);
  });

  it("mints guest ids into the money and reports them in p_guest_ids", async () => {
    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: {
        ...PAYLOAD,
        participants: [
          { kind: "user", userId: ME },
          { kind: "user", userId: OTHER },
          { kind: "guest", guestId: null, displayName: "Bia" },
        ],
        shares: [400, 400, 200],
      },
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    const args = lastCallArgs();
    const guestIds = args.p_guest_ids as string[];
    expect(guestIds).toHaveLength(1);

    const envelope = await expenseEnvelopeFromArgs(args, {
      versionNo: 1,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money?.participants[2]).toEqual({
      kind: "guest",
      guestId: guestIds[0],
      displayName: "Bia",
    });
  });

  it("sends an HMAC receipt digest for v1 with a receipt key and none without", async () => {
    const chave = "3".repeat(44);
    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: chave,
    });
    let args = lastCallArgs();
    const digest = fromPgBytea(args.p_receipt_digest as string);
    expect(digest).toEqual(await hmacSha256(account.receiptDigestKey, utf8(chave)));
    expect(equalBytes(digest, utf8(chave))).toBe(false);

    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });
    args = lastCallArgs();
    expect(args.p_receipt_digest).toBeUndefined();
  });

  it("edit carries the previous versionHash and chains onto it", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();

    await appendExpenseEdit({
      expenseId: EXPENSE,
      groupId: GROUP,
      expectedVersionNo: 1,
      header: { ...HEADER, title: "Jantar" },
      payload: PAYLOAD,
    });

    const args = lastCallArgs();
    expect(args.p_version_no).toBe(2);
    expect(args.p_expected_version_no).toBe(1);
    expect(args.p_prev_hash).toBe(toPgBytea(v1.versionHash));
    expect(args.p_lifecycle).toBe("active");
    expect(vi.mocked(syncGroupLedgerThrough).mock.calls.at(-1)?.[0]).toEqual(GROUP);

    const v2 = await expenseEnvelopeFromArgs(args, {
      versionNo: 2,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    expect(await verifyExpenseChain([v1, v2])).toBe(true);
    const opened = await openExpenseMoney(v2, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    const content = await openExpenseContent(v2, v2.contentCt, epochKey);
    expect(content.title).toBe("Jantar");
  });

  it("delete reuses the current money byte-equal and keeps the chain", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();
    const moneyJson = (state.expenses.get(EXPENSE)?.current?.moneyJson ?? "") as string;

    await appendExpenseDeletion({ expenseId: EXPENSE, groupId: GROUP });

    const args = lastCallArgs();
    expect(args.p_version_no).toBe(2);
    expect(args.p_expected_version_no).toBe(1);
    expect(args.p_lifecycle).toBe("deleted");

    const v2 = await expenseEnvelopeFromArgs(args, {
      versionNo: 2,
      lifecycle: "deleted",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(v2, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.moneyJson).toBe(moneyJson);
    expect(await verifyExpenseChain([v1, v2])).toBe(true);
  });

  it("refuses to restore an active expense before preparing or staging a version", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(currentEpochKey).mockClear();
    vi.mocked(publishLedgerOverlay).mockClear();

    await expect(appendExpenseRestore({ expenseId: EXPENSE, groupId: GROUP }))
      .rejects.toMatchObject({ code: "expense_not_deleted" });

    expect(currentEpochKey).not.toHaveBeenCalled();
    expect(publishLedgerOverlay).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses to edit a deleted expense with its byte-equal money before preparing or staging a version", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry?.current) throw new Error("seed missing");
    entry.current = { ...entry.current, lifecycle: "deleted" };
    vi.mocked(rpc).mockClear();
    vi.mocked(currentEpochKey).mockClear();
    vi.mocked(publishLedgerOverlay).mockClear();

    await expect(appendExpenseEdit({ expenseId: EXPENSE, groupId: GROUP, expectedVersionNo: 1, header: HEADER, payload: PAYLOAD }))
      .rejects.toMatchObject({ code: "expense_deleted" });

    expect(currentEpochKey).not.toHaveBeenCalled();
    expect(publishLedgerOverlay).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("restore reuses the deleted money byte-equal under lifecycle active", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry?.current) throw new Error("seed missing");
    const moneyJson = entry.current.moneyJson;
    entry.current = { ...entry.current, lifecycle: "deleted" };

    await appendExpenseRestore({ expenseId: EXPENSE, groupId: GROUP });

    const args = lastCallArgs();
    expect(args.p_lifecycle).toBe("active");
    const v2 = await expenseEnvelopeFromArgs(args, {
      versionNo: 2,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(v2, epochKey, account.identityPublicRaw);
    expect(opened.moneyJson).toBe(moneyJson);
  });

  it("refuses a locally invalid edit without calling the RPC", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry?.current) throw new Error("seed missing");
    entry.creatorId = OTHER;
    entry.current = {
      ...entry.current,
      participantUserIds: [OTHER],
      money: {
        ...entry.current.money,
        participants: [{ kind: "user", userId: OTHER }],
        shares: [1000],
      },
    };

    vi.mocked(rpc).mockClear();
    vi.mocked(syncGroupLedgerThrough).mockClear();

    await expect(
      appendExpenseEdit({
        expenseId: EXPENSE,
        groupId: GROUP,
        expectedVersionNo: 1,
        header: HEADER,
        payload: PAYLOAD,
      }),
    ).rejects.toMatchObject({ code: "not_expense_party", cause: "editor_not_allowed" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
    expect(vi.mocked(syncGroupLedgerThrough).mock.calls).toHaveLength(0);
  });

  it("refuses a settlement overpay without the flag and passes a covered one", async () => {
    state.rawNets.set(`user:${ME}`, -500);
    state.rawNets.set(`user:${OTHER}`, 500);

    await expect(
      appendSettlement({
        groupId: GROUP,
        settlementId: SETTLEMENT,
        operationId: OPERATION,
        fromKind: "user",
        fromId: ME,
        toUserId: OTHER,
        amountCents: 600,
        allowOverpay: false,
      }),
    ).rejects.toMatchObject({ code: "amount_exceeds_debt", cause: "settlement_overpay" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    const ack = await appendSettlement({
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user",
      fromId: ME,
      toUserId: OTHER,
      amountCents: 500,
      allowOverpay: false,
    });
    expect(ack).toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: 42 });

    const args = lastCallArgs();
    expect(args.p_from_kind).toBe("user");
    expect(args.p_operation_id).toBe(OPERATION);
    expect(args.p_allow_overpay).toBe(false);
    const envelope = settlementEnvelopeFromArgs(args);
    const opened = await openSettlement(envelope, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money).toEqual({ v: 1, amountCents: 500, allowOverpay: false });
  });

  it("signs a settlement void for an unvoided settlement", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());

    const ack = await appendSettlementVoid({ groupId: GROUP, settlementId: SETTLEMENT });
    expect(ack).toEqual({ ledgerVersion: 9, eventId: 43 });

    const args = lastCallArgs();
    expect(Object.keys(args).sort()).toEqual([
      "p_author_generation",
      "p_settlement_id",
      "p_signature",
    ]);
    const envelope: SettlementVoidEnvelope = {
      kind: "settlement_void",
      seq: 1,
      groupId: GROUP,
      settlementId: SETTLEMENT,
      authorId: account.userId,
      authorGeneration: account.generation,
      createdAt: new Date().toISOString(),
      signature: fromPgBytea(args.p_signature as string),
    };
    expect(await verifySettlementVoid(envelope, account.identityPublicRaw)).toBe(true);
  });

  it("rejects a void at its ack seq even after a later void folds successfully", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    const folded = baseState();
    folded.lastSeq = 11;
    folded.voidVerdicts.set(9, { ok: false, reason: "departed_member_net_change" });
    folded.voidVerdicts.set(11, { ok: true });
    folded.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 11 });
    vi.mocked(syncGroupLedgerThrough).mockResolvedValue(fakeLedger(folded));
    await expect(appendSettlementVoid({ groupId: GROUP, settlementId: SETTLEMENT }))
      .rejects.toMatchObject({ code: "fact_rejected", cause: "departed_member_net_change" });
  });

  it("syncs before validating and waits for its own fact after the ack", async () => {
    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    expect(vi.mocked(syncGroupLedger).mock.calls).toEqual([[GROUP]]);
    expect(vi.mocked(syncGroupLedger).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(rpc).mock.invocationCallOrder[0],
    );
    expect(vi.mocked(syncGroupLedgerThrough).mock.calls).toEqual([[GROUP, 7]]);
  });

  it("refuses to write into a group whose fold is blocked", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValue(fakeLedger(state, 3));
    await expect(
      appendNewExpense({ ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null }),
    ).rejects.toMatchObject({ code: "group_locked" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("rejects a malformed receipt key before any I/O", async () => {
    await expect(
      appendNewExpense({ ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: "1234 5678" }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(syncGroupLedger).mock.calls).toHaveLength(0);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("reports fact_rejected when its own fact folds invalid", async () => {
    const folded = baseState();
    folded.lastSeq = 7;
    folded.expenses.set(EXPENSE, {
      creatorId: null,
      createdAt: null,
      v1AssignmentRoomId: null,
      lastVersionNo: 1,
      versions: [{ seq: 7, versionNo: 1, valid: false, reason: "bad_signature", lifecycle: "active", authorId: ME }],
      current: null,
      invalidLatest: true,
      unsupported: false,
    });
    vi.mocked(syncGroupLedgerThrough).mockResolvedValue(fakeLedger(folded));
    await expect(
      appendNewExpense({ ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null }),
    ).rejects.toMatchObject({ code: "fact_rejected", cause: "bad_signature" });
  });

  it("does not confirm another author's version even when its identity and seq match the ack", async () => {
    vi.mocked(syncGroupLedgerThrough).mockImplementation(async (groupId, seq) => {
      const ledger = await confirmedLedger(groupId, seq);
      const version = ledger.state.expenses.get(EXPENSE)?.versions[0];
      if (version === undefined) throw new Error("Missing expense slot");
      version.authorId = OTHER;
      return ledger;
    });
    await expect(appendNewExpense({
      ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null,
    })).rejects.toMatchObject({ code: "invalid_wire" });
  });

  it("edits after an invalid latest version using the last stored slot and hash", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    entry.lastVersionNo = 2;
    entry.versions = [...entry.versions, {
      seq: 2, versionNo: 2, valid: false, reason: "bad_signature", lifecycle: "active", authorId: ME,
    }];
    entry.invalidLatest = true;
    const v2Invalid = { ...v1, versionNo: 2, prevHash: v1.versionHash, versionHash: randomBytes(32) };
    vi.mocked(loadExpenseEnvelopes).mockResolvedValue([v1, v2Invalid]);
    vi.mocked(rpc).mockClear();

    await appendExpenseEdit({ expenseId: EXPENSE, groupId: GROUP, expectedVersionNo: 2, header: HEADER, payload: PAYLOAD });

    const args = lastCallArgs();
    expect(args.p_version_no).toBe(3);
    expect(args.p_expected_version_no).toBe(2);
    expect(args.p_prev_hash).toBe(toPgBytea(v2Invalid.versionHash));
  });

  it("throws unauthenticated without an account and group_locked without the epoch key", async () => {
    useKeyStore.getState().setAccount(null);
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    useKeyStore.getState().setAccount(account);
    vi.mocked(currentEpochKey).mockRejectedValue(new LedgerError("group_locked"));
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "group_locked" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses edits whose cached envelopes do not reach the current version", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(loadExpenseEnvelopes).mockResolvedValue([]);
    vi.mocked(rpc).mockClear();

    await expect(
      appendExpenseEdit({
        expenseId: EXPENSE,
        groupId: GROUP,
        expectedVersionNo: 1,
        header: HEADER,
        payload: PAYLOAD,
      }),
    ).rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses an edit whose captured version is no longer the last stored one", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    entry.lastVersionNo = 2;
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseEdit({ expenseId: EXPENSE, groupId: GROUP, expectedVersionNo: 1, header: HEADER, payload: PAYLOAD }))
      .rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("sends a retry of its own created expense and refuses another author's id before any request", async () => {
    await seedExpenseAtVersion1();
    respondWith({ append_expense_version: () => ({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 1, eventId: null }) });
    vi.mocked(syncGroupLedgerThrough).mockResolvedValue(fakeLedger(state));
    const retry = { ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null };

    await expect(appendNewExpense(retry)).resolves.toEqual({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 1, eventId: null });
    expect(lastCallArgs().p_client_id).toBe(CLIENT);

    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    entry.versions = entry.versions.map((version) => ({ ...version, authorId: OTHER }));
    vi.mocked(rpc).mockClear();
    await expect(appendNewExpense(retry)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("sends a retry of its own recorded payment and refuses another author's operation before any request", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });
    const retry = {
      groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user" as const, fromId: ME, toUserId: OTHER,
      amountCents: 500, allowOverpay: false,
    };

    await expect(appendSettlement(retry)).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
    expect(lastCallArgs().p_operation_id).toBe(OPERATION);

    state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), authorId: OTHER });
    vi.mocked(rpc).mockClear();
    await expect(appendSettlement(retry)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses a payment amount outside whole positive centavos before any work and keeps the operation id reusable", async () => {
    state.rawNets.set(`user:${ME}`, -500);
    state.rawNets.set(`user:${OTHER}`, 500);
    for (const amountCents of [0, 12.5, -300, MAX_EXPENSE_CENTS + 1]) {
      await expect(
        appendSettlement({
          groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user", fromId: ME,
          toUserId: OTHER, amountCents, allowOverpay: false,
        }),
      ).rejects.toMatchObject({ code: "invalid_argument" });
    }
    expect(vi.mocked(syncGroupLedger).mock.calls).toHaveLength(0);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    await expect(
      appendSettlement({
        groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user", fromId: ME,
        toUserId: OTHER, amountCents: 500, allowOverpay: false,
      }),
    ).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: 42 });
  });

  it("refuses a retry that changes the recorded amount before any request", async () => {
    state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), amountCents: 1500 });
    await expect(
      appendSettlement({
        groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user", fromId: ME,
        toUserId: OTHER, amountCents: 1200, allowOverpay: false,
      }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses a replay whose stored amount differs after the ack and fold", async () => {
    state.rawNets.set(`user:${ME}`, -1500);
    state.rawNets.set(`user:${OTHER}`, 1500);
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });
    await expect(
      appendSettlement({
        groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user", fromId: ME,
        toUserId: OTHER, amountCents: 1200, allowOverpay: false,
      }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
    expect(optimisticLedgerState(state).settlements.size).toBe(0);
  });

  it("refuses the concurrent twin that changes the amount while the first payment is in flight", async () => {
    state.rawNets.set(`user:${ME}`, -2000);
    state.rawNets.set(`user:${OTHER}`, 2000);
    const folded = baseState();
    folded.lastSeq = 8;
    folded.settlements.set(SETTLEMENT, { ...confirmedSettlement(), amountCents: 1500 });
    vi.mocked(syncGroupLedgerThrough).mockResolvedValue(fakeLedger(folded));
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });

    const first = appendSettlement({
      groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user", fromId: ME,
      toUserId: OTHER, amountCents: 1500, allowOverpay: false,
    });
    const twin = appendSettlement({
      groupId: GROUP, settlementId: SETTLEMENT, operationId: OPERATION, fromKind: "user", fromId: ME,
      toUserId: OTHER, amountCents: 1200, allowOverpay: false,
    });
    const twinRefusal = twin.then(
      () => {
        throw new Error("the twin should have been refused");
      },
      (error: unknown) => error,
    );
    await expect(first).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
    await expect(twinRefusal).resolves.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
  });

  it("does not preview a replay the server stored under another settlement id as a second payment", async () => {
    state.rawNets.set(`user:${ME}`, -800);
    state.rawNets.set(`user:${OTHER}`, 800);
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    const reached = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
      expect(name).toBe("append_settlement");
      reached.resolve();
      await held.promise;
      const decoded = decode({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
      if (!decoded.ok) throw new LedgerError("invalid_wire");
      return decoded.value;
    });

    const replay = appendSettlement({
      groupId: GROUP, settlementId: OPERATION, operationId: OPERATION, fromKind: "user", fromId: ME,
      toUserId: OTHER, amountCents: 500, allowOverpay: false,
    });
    await reached.promise;

    const overlay = optimisticLedgerState(state);
    expect(overlay.settlements.size).toBe(1);
    expect(overlay.rawNets.get(`user:${ME}`)).toBe(-800);
    expect(overlay.rawNets.get(`user:${OTHER}`)).toBe(800);

    held.resolve();
    await expect(replay).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
  });

  it("shows a sealed version over the confirmed fold until the server confirms it", async () => {
    let shown: number | undefined;
    respondWith({
      append_expense_version: () => {
        shown = optimisticLedgerState(state).expenses.get(EXPENSE)?.current?.money.totalCents;
        return ACKS.append_expense_version();
      },
    });

    await appendNewExpense({ ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null });

    expect(shown).toBe(1000);
    expect(optimisticLedgerState(state).expenses.has(EXPENSE)).toBe(false);
    expect(vi.mocked(publishLedgerOverlay).mock.calls).toEqual([[GROUP, 1]]);
  });

  it("drops a refused version from the overlay and republishes the confirmed fold", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(publishLedgerOverlay).mockClear();
    let shown: string | undefined;
    respondWith({
      append_expense_version: () => {
        shown = optimisticLedgerState(state).expenses.get(EXPENSE)?.current?.lifecycle;
        throw new LedgerError("stale_version");
      },
    });

    await expect(appendExpenseDeletion({ expenseId: EXPENSE, groupId: GROUP })).rejects.toMatchObject({ code: "stale_version" });

    expect(shown).toBe("deleted");
    expect(optimisticLedgerState(state).expenses.get(EXPENSE)?.current?.lifecycle).toBe("active");
    expect(vi.mocked(publishLedgerOverlay).mock.calls).toEqual([[GROUP, 1], [GROUP, 1]]);
  });

  it("carries content from history only when the opened row belongs to this group", async () => {
    const { envelope, opened, content } = await seedExpenseAtVersion1();
    vi.mocked(loadContents).mockResolvedValue(new Map());
    const history = (groupId: string) => ({
      versions: [{ ...opened, groupId }], contents: new Map([[1, content]]),
      contentHashes: new Map([[1, envelope.contentHash]]), chainValid: true,
    });
    vi.mocked(loadExpenseHistory).mockResolvedValue(history("88888888-8888-4888-8888-888888888888"));
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseDeletion({ expenseId: EXPENSE, groupId: GROUP })).rejects.toMatchObject({ code: "invalid_wire" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    vi.mocked(loadExpenseHistory).mockResolvedValue(history(GROUP));
    await appendExpenseDeletion({ expenseId: EXPENSE, groupId: GROUP });
    expect(lastCallArgs().p_lifecycle).toBe("deleted");
  });
});

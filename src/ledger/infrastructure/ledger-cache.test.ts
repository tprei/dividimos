import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import type { ExpenseEnvelope, StoredSettlementEnvelope } from "@/ledger/infrastructure/fact-envelope";
import { applyFact, emptyGroupLedgerState } from "@/ledger/domain/fold";
import type { ContentV1 } from "@/ledger/domain/facts";
import {
  deleteCachedLedger,
  FOLD_VERSION,
  readCachedContents,
  readCachedEnvelopes,
  readCachedLedger,
  writeCachedContents,
  writeCachedLedger,
  wipeLedgerCache,
  type CachedContent,
  type CachedFact,
} from "./ledger-cache";
import { type CachedGroupLedger } from "../domain/fold";

const GROUP = "10000000-0000-0000-0000-000000000001";
const EXPENSE_A = "10000000-0000-0000-0000-000000000002";
const EXPENSE_B = "10000000-0000-0000-0000-000000000003";
const USER = "00000000-0000-0000-0000-000000000001";
const CREATED_AT = "2026-11-02T12:00:00.000Z";

const bytes = (fill: number, length = 32): Uint8Array => new Uint8Array(length).fill(fill);

function expenseEnvelope(expenseId: string, versionNo: number, seq: number, seed: number): ExpenseEnvelope {
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP,
    expenseId,
    versionNo,
    authorId: USER,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [USER],
    guestIds: [],
    createdAt: CREATED_AT,
    moneyCt: bytes(seed),
    contentHash: bytes(seed + 1),
    prevHash: bytes(seed + 2),
    signature: bytes(seed + 3, 64),
    versionHash: bytes(seed + 4),
  };
}

function settlementEnvelope(seq: number, seed: number): StoredSettlementEnvelope {
  return {
    kind: "settlement",
    seq,
    groupId: GROUP,
    settlementId: "10000000-0000-0000-0000-000000000004",
    operationId: "10000000-0000-0000-0000-000000000005",
    fromKind: "user",
    fromId: USER,
    toUserId: "00000000-0000-0000-0000-000000000002",
    authorId: USER,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: true,
    bill: null,
    moneyCt: bytes(seed),
    signature: bytes(seed + 1, 64),
    createdAt: CREATED_AT,
  };
}

function membershipFact(change: "invited" | "accepted" | "departed", seq: number): CachedFact {
  return { kind: "membership", seq, groupId: GROUP, userId: USER, change, createdAt: CREATED_AT };
}

function entry(state: CachedGroupLedger["state"], lastSeq: number, blockedAtSeq: number | null): CachedGroupLedger {
  return { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq, state, blockedAtSeq };
}

function content(label: string): ContentV1 {
  return {
    v: 1,
    title: label,
    merchantName: null,
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [],
    itemAssignments: null,
    splitMethod: null,
  };
}

describe("ledger cache", () => {
  beforeEach(async () => {
    await wipeLedgerCache();
  });

  it("round-trips a cached group ledger with its folded state", async () => {
    const state = applyFact(emptyGroupLedgerState(GROUP), {
      kind: "membership",
      seq: 1,
      groupId: GROUP,
      userId: USER,
      change: "accepted",
      createdAt: CREATED_AT,
    });
    const saved = entry(state, 1, null);
    await writeCachedLedger(saved, [membershipFact("accepted", 1)]);
    const loaded = await readCachedLedger(GROUP);
    expect(loaded).not.toBeNull();
    expect(loaded!.groupId).toBe(GROUP);
    expect(loaded!.lastSeq).toBe(1);
    expect(loaded!.blockedAtSeq).toBeNull();
    expect(loaded!.state.members.get(USER)).toBe("accepted");
  });

  it("returns null for a group that was never saved", async () => {
    await expect(readCachedLedger(GROUP)).resolves.toBeNull();
  });

  it("stores a blocked seq with the entry", async () => {
    const state = emptyGroupLedgerState(GROUP);
    await writeCachedLedger(entry(state, 4, 5), []);
    const loaded = await readCachedLedger(GROUP);
    expect(loaded!.blockedAtSeq).toBe(5);
    expect(loaded!.lastSeq).toBe(4);
  });

  it("returns cached expense envelopes in ascending version order", async () => {
    const late = expenseEnvelope(EXPENSE_A, 2, 6, 10);
    const early = expenseEnvelope(EXPENSE_A, 1, 5, 20);
    const newest = expenseEnvelope(EXPENSE_A, 3, 7, 30);
    const settlement = settlementEnvelope(8, 40);
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 8, null), [
      { kind: "expense_version", envelope: late },
      { kind: "expense_version", envelope: early },
      { kind: "membership", seq: 1, groupId: GROUP, userId: USER, change: "invited", createdAt: CREATED_AT },
      { kind: "expense_version", envelope: newest },
      { kind: "settlement", envelope: settlement },
    ]);
    const envelopes = await readCachedEnvelopes(EXPENSE_A);
    expect(envelopes.map((envelope) => envelope.versionNo)).toEqual([1, 2, 3]);
    expect(envelopes[0]).toEqual(early);
    expect(envelopes[1]).toEqual(late);
    expect(envelopes[2]).toEqual(newest);
    expect(await readCachedEnvelopes(EXPENSE_B)).toEqual([]);
  });

  it("replaces a fact when the same group seq is saved again", async () => {
    const first = expenseEnvelope(EXPENSE_A, 1, 5, 10);
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 5, null), [
      { kind: "expense_version", envelope: first },
    ]);
    const second = expenseEnvelope(EXPENSE_A, 1, 5, 99);
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 5, null), [
      { kind: "expense_version", envelope: second },
    ]);
    const envelopes = await readCachedEnvelopes(EXPENSE_A);
    expect(envelopes).toEqual([second]);
  });

  it("purges a group's entry and facts without touching another group", async () => {
    const other = "10000000-0000-0000-0000-000000000010";
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 5, null), [
      { kind: "expense_version", envelope: expenseEnvelope(EXPENSE_A, 1, 5, 10) },
    ]);
    await writeCachedLedger({ ...entry(emptyGroupLedgerState(other), 1, null), groupId: other }, [
      { kind: "expense_version", envelope: { ...expenseEnvelope(EXPENSE_B, 1, 1, 20), groupId: other } },
    ]);
    await deleteCachedLedger(GROUP);
    await expect(readCachedLedger(GROUP)).resolves.toBeNull();
    await expect(readCachedEnvelopes(EXPENSE_A)).resolves.toEqual([]);
    await expect(readCachedLedger(other)).resolves.not.toBeNull();
    await expect(readCachedEnvelopes(EXPENSE_B)).resolves.toHaveLength(1);
  });

  it("drops a deleted group's contents with its facts and watermark", async () => {
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 5, null), [
      { kind: "expense_version", envelope: expenseEnvelope(EXPENSE_A, 1, 5, 10) },
    ]);
    await writeCachedContents([{ groupId: GROUP, expenseId: EXPENSE_A, versionNo: 1, content: content("Primeira") }]);
    await deleteCachedLedger(GROUP);
    await expect(readCachedLedger(GROUP)).resolves.toBeNull();
    await expect(readCachedEnvelopes(EXPENSE_A)).resolves.toEqual([]);
    await expect(readCachedContents([EXPENSE_A])).resolves.toEqual(new Map());
  });

  it("round-trips contents per expense and version", async () => {
    const rows: CachedContent[] = [
      { groupId: GROUP, expenseId: EXPENSE_A, versionNo: 2, content: content("Segunda") },
      { groupId: GROUP, expenseId: EXPENSE_A, versionNo: 1, content: content("Primeira") },
      { groupId: GROUP, expenseId: EXPENSE_B, versionNo: 1, content: content("Outro") },
    ];
    await writeCachedContents(rows);
    const loaded = await readCachedContents([EXPENSE_A, EXPENSE_B, "10000000-0000-0000-0000-000000000009"]);
    expect(loaded.get(EXPENSE_A)?.get(1)).toEqual(content("Primeira"));
    expect(loaded.get(EXPENSE_A)?.get(2)).toEqual(content("Segunda"));
    expect(loaded.get(EXPENSE_B)?.get(1)).toEqual(content("Outro"));
    expect(loaded.has("10000000-0000-0000-0000-000000000009")).toBe(false);
  });

  it("wipes everything and keeps working afterwards", async () => {
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 1, null), [membershipFact("invited", 1)]);
    await writeCachedContents([{ groupId: GROUP, expenseId: EXPENSE_A, versionNo: 1, content: content("X") }]);
    await wipeLedgerCache();
    await expect(readCachedLedger(GROUP)).resolves.toBeNull();
    await expect(readCachedContents([EXPENSE_A])).resolves.toEqual(new Map());
    await writeCachedLedger(entry(emptyGroupLedgerState(GROUP), 1, null), [membershipFact("invited", 1)]);
    await expect(readCachedLedger(GROUP)).resolves.not.toBeNull();
  });
});

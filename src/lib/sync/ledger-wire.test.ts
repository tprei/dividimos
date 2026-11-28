import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import {
  sealExpenseVersion,
  sealSettlement,
  sealSettlementVoid,
  verifyExpenseChain,
  type ExpenseVersionMetadata,
  type SealedExpenseVersion,
  type StoredSettlementEnvelope,
  type SettlementMetadata,
  type SettlementVoidEnvelope,
  type SettlementVoidMetadata,
} from "@/lib/ledger/facts/envelope";
import type { ContentV1, MoneyV1, SettlementMoneyV1 } from "@/lib/ledger/facts/types";
import {
  decodeDirectoryKeyRows,
  decodeExpenseHistory,
  decodeGroupExpenseContents,
  decodeLedgerExpenseContext,
  decodeLedgerSettlementGroup,
  decodeLedgerSince,
  decodeMyExpenseContents,
  toCachedFacts,
  toExpenseEnvelope,
} from "./ledger-wire";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const GROUP = gid(1);
const EXPENSE = gid(2);
const SETTLEMENT_ID = gid(3);
const OPERATION_ID = gid(4);
const ALICE = uid(1);
const BOB = uid(2);
const CREATED_AT = "2026-11-02T12:00:00.000Z";

const money: MoneyV1 = {
  v: 1,
  expenseType: "itemized",
  totalCents: 1000,
  participants: [
    { kind: "user", userId: ALICE },
    { kind: "user", userId: BOB },
  ],
  shares: [400, 600],
  payers: [{ participantIndex: 0, amountCents: 1000 }],
  assignmentRoomId: null,
};

const content: ContentV1 = {
  v: 1,
  title: "Almoço de equipe",
  merchantName: "Restaurante Bom",
  occurredOn: "2026-11-01",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  items: [
    {
      description: "Prato feito",
      quantityMilliunits: 2000,
      unitPriceCents: 400,
      totalPriceCents: 800,
      icon: null,
    },
  ],
  itemAssignments: null,
  splitMethod: "equal",
};

async function sealChain(): Promise<SealedExpenseVersion[]> {
  const epochKey = await importAeadKey(generateSymmetricKeyBytes());
  const identity = await generateIdentityKeyPair();
  const signingKey = await importSigningKey(identity.privatePkcs8);
  const sealed: SealedExpenseVersion[] = [];
  let prevHash: Uint8Array = new Uint8Array(32);
  const titles = ["Primeira", "Segunda", "Terceira"];
  for (let versionNo = 1; versionNo <= 3; versionNo++) {
    const metadata: ExpenseVersionMetadata = {
      kind: "expense_version",
      seq: versionNo + 4,
      groupId: GROUP,
      expenseId: EXPENSE,
      versionNo,
      authorId: ALICE,
      authorGeneration: 1,
      epoch: 1,
      schemaVersion: 1,
      lifecycle: "active",
      participantUserIds: [ALICE, BOB],
      guestIds: [],
      createdAt: CREATED_AT,
    };
    const version = await sealExpenseVersion({
      metadata,
      money,
      content: { ...content, title: titles[versionNo - 1] },
      epochKey,
      signingKey,
      prevHash,
    });
    sealed.push(version);
    prevHash = version.versionHash;
  }
  return sealed;
}

function expenseWire(sealed: SealedExpenseVersion): Record<string, unknown> {
  return {
    kind: "expense_version",
    seq: sealed.seq,
    groupId: sealed.groupId,
    expenseId: sealed.expenseId,
    versionNo: sealed.versionNo,
    authorId: sealed.authorId,
    authorGeneration: sealed.authorGeneration,
    epoch: sealed.epoch,
    schemaVersion: sealed.schemaVersion,
    lifecycle: sealed.lifecycle,
    participantUserIds: sealed.participantUserIds,
    guestIds: sealed.guestIds,
    createdAt: sealed.createdAt,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
  };
}

async function settlementFixture(): Promise<{ raw: Record<string, unknown>; envelope: StoredSettlementEnvelope }> {
  const epochKey = await importAeadKey(generateSymmetricKeyBytes());
  const identity = await generateIdentityKeyPair();
  const signingKey = await importSigningKey(identity.privatePkcs8);
  const metadata: SettlementMetadata = {
    kind: "settlement",
    seq: 9,
    groupId: GROUP,
    settlementId: SETTLEMENT_ID,
    operationId: OPERATION_ID,
    fromKind: "user",
    fromId: BOB,
    toUserId: ALICE,
    authorId: BOB,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    createdAt: CREATED_AT,
  };
  const settlementMoney: SettlementMoneyV1 = { v: 1, amountCents: 300, allowOverpay: true };
  const sealed = await sealSettlement({ metadata, money: settlementMoney, epochKey, signingKey });
  const envelope = { ...sealed, allowOverpay: settlementMoney.allowOverpay };
  return {
    raw: {
      ...envelope,
      moneyCt: toPgBytea(sealed.moneyCt),
      signature: toPgBytea(sealed.signature),
    },
    envelope,
  };
}

async function voidFixture(): Promise<{ raw: Record<string, unknown>; envelope: SettlementVoidEnvelope }> {
  const identity = await generateIdentityKeyPair();
  const signingKey = await importSigningKey(identity.privatePkcs8);
  const metadata: SettlementVoidMetadata = {
    kind: "settlement_void",
    seq: 10,
    groupId: GROUP,
    settlementId: SETTLEMENT_ID,
    authorId: BOB,
    authorGeneration: 1,
    createdAt: CREATED_AT,
  };
  const sealed = await sealSettlementVoid({ metadata, signingKey });
  return {
    raw: { ...sealed, signature: toPgBytea(sealed.signature) },
    envelope: sealed,
  };
}

function fullPage(facts: unknown[]): Record<string, unknown> {
  return { facts, ledgerVersion: 10, hasMore: false };
}

describe("ledger wire decoders", () => {
  it("decodes a fact page into complete envelopes", async () => {
    const sealed = await sealChain();
    const settlement = await settlementFixture();
    const settlementVoid = await voidFixture();
    const membership = {
      kind: "membership",
      seq: 1,
      groupId: GROUP,
      userId: ALICE,
      change: "accepted",
      createdAt: CREATED_AT,
    };
    const guestClaim = {
      kind: "guest_claim",
      seq: 2,
      groupId: GROUP,
      guestId: gid(5),
      userId: BOB,
      createdAt: CREATED_AT,
    };
    const raw = fullPage([
      membership,
      guestClaim,
      expenseWire(sealed[0]),
      settlement.raw,
      settlementVoid.raw,
    ]);
    const decoded = decodeLedgerSince(raw);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.value.ledgerVersion).toBe(10);
    expect(decoded.value.hasMore).toBe(false);
    const facts = await toCachedFacts(decoded.value.facts);
    expect(facts).toHaveLength(5);
    const [membershipFact, claimFact, expenseFact, settlementFact, voidFact] = facts;
    expect(membershipFact).toEqual(membership);
    expect(claimFact).toEqual(guestClaim);
    expect(expenseFact).toEqual({
      kind: "expense_version",
      // The decoded envelope never carries the content ciphertext.
      envelope: { ...sealed[0], contentCt: undefined },
    });
    expect(settlementFact).toEqual({ kind: "settlement", envelope: settlement.envelope });
    expect(voidFact).toEqual({ kind: "settlement_void", envelope: settlementVoid.envelope });
  });

  it("rejects malformed fact pages", async () => {
    const sealed = await sealChain();
    const good = expenseWire(sealed[0]);
    expect(decodeLedgerSince({ facts: [good], ledgerVersion: 1, hasMore: false, extra: true }).ok).toBe(false);
    expect(decodeLedgerSince({ facts: [good] }).ok).toBe(false);
    expect(decodeLedgerSince("nope").ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, kind: "carrier_pigeon" }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, moneyCt: "zz11" }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, seq: 1.5 }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, lifecycle: "archived" }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, surprise: 1 }])).ok).toBe(false);
    expect(decodeLedgerSince({ facts: [good], ledgerVersion: 1, hasMore: "yes" }).ok).toBe(false);
    expect(decodeLedgerSince({ facts: [good], ledgerVersion: null, hasMore: false }).ok).toBe(false);
    expect(
      decodeLedgerSince(fullPage([{ kind: "membership", seq: 1, groupId: GROUP, userId: ALICE, change: "kicked", createdAt: CREATED_AT }])).ok,
    ).toBe(false);
  });

  it("requires exactly the settlement wire keys and a boolean overpay mirror", async () => {
    const { raw } = await settlementFixture();
    const { allowOverpay, ...withoutMirror } = raw;
    expect(allowOverpay).toBe(true);
    expect(decodeLedgerSince(fullPage([withoutMirror])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...raw, allowOverpay: "true" }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...raw, amountCents: 300 }])).ok).toBe(false);
  });

  it("decodes content pages for one group and across groups", async () => {
    const groupRow = {
      expenseId: EXPENSE,
      versionNo: 1,
      epoch: 1,
      contentCt: toPgBytea(new Uint8Array(16).fill(7)),
      createdAt: CREATED_AT,
    };
    const groupDecoded = decodeGroupExpenseContents([groupRow]);
    expect(groupDecoded.ok).toBe(true);
    expect(decodeGroupExpenseContents([{ ...groupRow, groupId: GROUP }]).ok).toBe(false);
    expect(decodeGroupExpenseContents([{ ...groupRow, versionNo: 0.5 }]).ok).toBe(false);

    const myRow = { ...groupRow, groupId: GROUP };
    const myDecoded = decodeMyExpenseContents([myRow]);
    expect(myDecoded.ok).toBe(true);
    if (myDecoded.ok) {
      expect(myDecoded.value[0].groupId).toBe(GROUP);
      expect(myDecoded.value[0].contentCt).toEqual(new Uint8Array(16).fill(7));
    }
    expect(decodeMyExpenseContents([groupRow]).ok).toBe(false);
  });

  it("rebuilds chained envelopes from history rows", async () => {
    const sealed = await sealChain();
    const rows = sealed.map((version) => {
      const fields = expenseWire(version);
      delete fields.kind;
      return { ...fields, contentCt: toPgBytea(version.contentCt) };
    });
    expect(decodeExpenseHistory(rows.map((row) => ({ ...row, kind: "expense_version" }))).ok).toBe(false);
    const decoded = decodeExpenseHistory(rows);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.value).toHaveLength(3);
    const envelopes = await Promise.all(decoded.value.map((row) => toExpenseEnvelope(row)));
    for (let i = 0; i < sealed.length; i++) {
      expect(envelopes[i]).toEqual(sealed[i]);
      expect(envelopes[i].versionHash).toEqual(sealed[i].versionHash);
    }
    expect(await verifyExpenseChain(envelopes)).toBe(true);
  });

  it("decodes directory key rows", () => {
    const row = {
      userId: ALICE,
      generation: 1,
      identityPublicKey: toPgBytea(new Uint8Array(32).fill(1)),
      encryptionPublicKey: toPgBytea(new Uint8Array(32).fill(2)),
      endorsement: null,
      createdAt: CREATED_AT,
      supersededAt: null,
    };
    const decoded = decodeDirectoryKeyRows([row]);
    expect(decoded.ok).toBe(true);
    expect(decodeDirectoryKeyRows([{ ...row, generation: 0 }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...row, identityPublicKey: "deadbeef" }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...row, extra: 1 }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...row, supersededAt: 3 }]).ok).toBe(false);
  });

  it("decodes expense and settlement locators without content", () => {
    const context = { groupId: GROUP, assignmentRoom: { id: gid(5), hostUserId: ALICE }, claimLinks: [{ guestId: gid(6), generation: 2 }] };
    expect(decodeLedgerExpenseContext(context)).toEqual({ ok: true, value: context });
    expect(decodeLedgerExpenseContext({ ...context, assignmentRoom: null, claimLinks: [] }).ok).toBe(true);
    expect(decodeLedgerExpenseContext({ ...context, title: "Almoço" }).ok).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, assignmentRoom: { id: gid(5) } }).ok).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, claimLinks: [{ guestId: gid(6) }] }).ok).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, claimLinks: [{ guestId: gid(6), generation: 2, extra: 1 }] }).ok).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, claimLinks: [{ guestId: gid(6), generation: 1.5 }] }).ok).toBe(false);
    expect(decodeLedgerSettlementGroup({ groupId: GROUP })).toEqual({ ok: true, value: { groupId: GROUP } });
    expect(decodeLedgerSettlementGroup({ groupId: GROUP, amountCents: 800 }).ok).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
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
} from "@/ledger/infrastructure/fact-envelope";
import type { ContentV1, MoneyV1, SettlementMoneyV1 } from "@/ledger/domain/facts";
import { acceptedMutations } from "@/test/wire-mutations";
import { refundBillId } from "@/ledger/domain/refund-bill";
import {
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

async function sealChain(expenseId = EXPENSE): Promise<SealedExpenseVersion[]> {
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
      expenseId,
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
  const envelope = { ...sealed, allowOverpay: settlementMoney.allowOverpay, bill: null };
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
    const raw = fullPage([membership, guestClaim, expenseWire(sealed[0]), settlement.raw, settlementVoid.raw]);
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

  it("decodes a devolução, whose id has 8 where a random one has 4", async () => {
    const refundId = "10000000-0000-8000-0000-000000000002";
    const [sealed] = await sealChain(refundBillId(EXPENSE));

    const decoded = decodeLedgerSince(fullPage([expenseWire(sealed)]));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const [fact] = await toCachedFacts(decoded.value.facts);
    expect(fact).toMatchObject({ kind: "expense_version", envelope: { expenseId: refundId } });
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
      decodeLedgerSince(
        fullPage([
          { kind: "membership", seq: 1, groupId: GROUP, userId: ALICE, change: "kicked", createdAt: CREATED_AT },
        ]),
      ).ok,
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

  it("decodes expense and settlement locators without content", () => {
    const context = {
      groupId: GROUP,
      assignmentRoom: { id: gid(5), hostUserId: ALICE },
      claimLinks: [{ guestId: gid(6), generation: 2 }],
    };
    expect(decodeLedgerExpenseContext(context)).toEqual({ ok: true, value: context });
    expect(decodeLedgerExpenseContext({ ...context, assignmentRoom: null, claimLinks: [] }).ok).toBe(true);
    expect(decodeLedgerExpenseContext({ ...context, title: "Almoço" }).ok).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, assignmentRoom: { id: gid(5) } }).ok).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, claimLinks: [{ guestId: gid(6) }] }).ok).toBe(false);
    expect(
      decodeLedgerExpenseContext({ ...context, claimLinks: [{ guestId: gid(6), generation: 2, extra: 1 }] }).ok,
    ).toBe(false);
    expect(decodeLedgerExpenseContext({ ...context, claimLinks: [{ guestId: gid(6), generation: 1.5 }] }).ok).toBe(
      false,
    );
    expect(decodeLedgerSettlementGroup({ groupId: GROUP })).toEqual({ ok: true, value: { groupId: GROUP } });
    expect(decodeLedgerSettlementGroup({ groupId: GROUP, amountCents: 800 }).ok).toBe(false);
  });

  it("rejects unknown keys and unknown variants at the fact that carries them", async () => {
    const [version] = await sealChain();
    const voidFact = await voidFixture();
    const membership = {
      kind: "membership",
      seq: 1,
      groupId: GROUP,
      userId: ALICE,
      change: "accepted",
      createdAt: CREATED_AT,
    };
    expect(decodeLedgerSince(fullPage([{ ...voidFact.raw, extra: 1 }]))).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["facts", 0, "extra"] },
    });
    expect(decodeLedgerSince(fullPage([{ ...membership, change: "left" }]))).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["facts", 0, "change"] },
    });
    expect(
      decodeLedgerSince(
        fullPage([{ kind: "guest_claim", seq: 2, groupId: GROUP, guestId: gid(5), createdAt: CREATED_AT }]),
      ),
    ).toEqual({ ok: false, issue: { code: "invalid_wire", path: ["facts", 0, "userId"] } });
    expect(decodeLedgerSince(fullPage([{ ...expenseWire(version), kind: "x" }]))).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["facts", 0, "kind"] },
    });
  });

  it("rejects history rows without ciphertext and context rooms with extra keys", async () => {
    const [version] = await sealChain();
    const row = expenseWire(version);
    delete row.kind;
    expect(decodeExpenseHistory([row])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: [0, "contentCt"] },
    });
    expect(
      decodeLedgerExpenseContext({
        groupId: GROUP,
        assignmentRoom: { id: gid(5), hostUserId: ALICE, extra: 1 },
        claimLinks: [],
      }),
    ).toEqual({ ok: false, issue: { code: "invalid_wire", path: ["assignmentRoom", "extra"] } });
  });

  it("expense_version preserves version semantics and decoded bytes", async () => {
    const [version] = await sealChain();
    const good = expenseWire(version);
    expect(decodeLedgerSince(fullPage([{ ...good, moneyCt: "\\xzz" }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, participantUserIds: [""] }])).ok).toBe(false);
    expect(decodeLedgerSince(fullPage([{ ...good, versionNo: 1.5 }])).ok).toBe(false);
    const wide = decodeLedgerSince(fullPage([{ ...good, versionNo: 2 ** 53, moneyCt: "\\x01020304" }]));
    expect(wide.ok).toBe(true);
    if (!wide.ok) return;
    expect(wide.value.facts[0]).toMatchObject({
      kind: "expense_version",
      wire: { versionNo: 2 ** 53, moneyCt: new Uint8Array([1, 2, 3, 4]) },
    });
  });

  it("decodes a settlement's bill link into bytes", async () => {
    const { raw } = await settlementFixture();
    const bill = { ct: "\\x0a0b", signature: "\\x0c" };

    const without = decodeLedgerSince(fullPage([raw]));
    const linked = decodeLedgerSince(fullPage([{ ...raw, bill }]));

    expect(without).toMatchObject({ ok: true, value: { facts: [{ envelope: { bill: null } }] } });
    expect(linked).toMatchObject({
      ok: true,
      value: { facts: [{ envelope: { bill: { ct: new Uint8Array([10, 11]), signature: new Uint8Array([12]) } } }] },
    });
  });

  it("rejects a settlement whose bill link is not whole", async () => {
    const { raw } = await settlementFixture();
    const missing = { ...raw };
    delete missing.bill;
    const broken = [
      missing,
      { ...raw, bill: {} },
      { ...raw, bill: { ct: "\\x00", signature: "\\x00", extra: 1 } },
      { ...raw, bill: "\\x00" },
    ];

    for (const fact of broken) expect(decodeLedgerSince(fullPage([fact])).ok).toBe(false);
  });

  it("accepts exactly the expected expense_version mutations", async () => {
    const [version] = await sealChain();
    const accepted = acceptedMutations(expenseWire(version), (value) => decodeLedgerSince(fullPage([value])).ok);
    expect(accepted).toEqual([
      "seq=0",
      "seq=-1",
      "seq=1",
      "seq=2^31",
      "seq=2^53",
      "groupId=x",
      "groupId=bytea",
      "groupId=badBytea",
      "expenseId=x",
      "expenseId=bytea",
      "expenseId=badBytea",
      "versionNo=0",
      "versionNo=-1",
      "versionNo=1",
      "versionNo=2^31",
      "versionNo=2^53",
      "authorId=x",
      "authorId=bytea",
      "authorId=badBytea",
      "authorGeneration=0",
      "authorGeneration=-1",
      "authorGeneration=1",
      "authorGeneration=2^31",
      "authorGeneration=2^53",
      "epoch=0",
      "epoch=-1",
      "epoch=1",
      "epoch=2^31",
      "epoch=2^53",
      "schemaVersion=0",
      "schemaVersion=-1",
      "schemaVersion=1",
      "schemaVersion=2^31",
      "schemaVersion=2^53",
      "participantUserIds=array",
      "guestIds=array",
      "createdAt=empty",
      "createdAt=x",
      "createdAt=bytea",
      "createdAt=badBytea",
      "moneyCt=bytea",
      "contentHash=bytea",
      "prevHash=bytea",
      "signature=bytea",
    ]);
  });

  it("accepts exactly the expected settlement mutations", async () => {
    const { raw } = await settlementFixture();
    const accepted = acceptedMutations(raw, (value) => decodeLedgerSince(fullPage([value])).ok);
    expect(accepted).toEqual([
      "seq=0",
      "seq=-1",
      "seq=1",
      "seq=2^31",
      "seq=2^53",
      "groupId=x",
      "groupId=bytea",
      "groupId=badBytea",
      "settlementId=x",
      "settlementId=bytea",
      "settlementId=badBytea",
      "operationId=x",
      "operationId=bytea",
      "operationId=badBytea",
      "fromId=x",
      "fromId=bytea",
      "fromId=badBytea",
      "toUserId=x",
      "toUserId=bytea",
      "toUserId=badBytea",
      "authorId=x",
      "authorId=bytea",
      "authorId=badBytea",
      "authorGeneration=0",
      "authorGeneration=-1",
      "authorGeneration=1",
      "authorGeneration=2^31",
      "authorGeneration=2^53",
      "epoch=0",
      "epoch=-1",
      "epoch=1",
      "epoch=2^31",
      "epoch=2^53",
      "schemaVersion=0",
      "schemaVersion=-1",
      "schemaVersion=1",
      "schemaVersion=2^31",
      "schemaVersion=2^53",
      "createdAt=empty",
      "createdAt=x",
      "createdAt=bytea",
      "createdAt=badBytea",
      "moneyCt=bytea",
      "signature=bytea",
      "allowOverpay=true",
      "bill=null",
    ]);
  });
});

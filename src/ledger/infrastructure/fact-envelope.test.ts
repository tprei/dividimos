import { beforeAll, describe, expect, it } from "vitest";

import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import {
  expenseVersionHash,
  openExpenseContent,
  openExpenseMoney,
  openSettlement,
  sealExpenseVersion,
  sealSettlement,
  sealSettlementVoid,
  verifyExpenseChain,
  verifySettlementVoid,
  type ExpenseEnvelope,
  type ExpenseVersionMetadata,
  type SealedExpenseVersion,
  type SettlementMetadata,
} from "./fact-envelope";
import { foldGroupLedger } from "@/ledger/domain/fold";
import type { ContentV1, ContentV2, ExpenseContent, MoneyV1, SettlementMoneyV1 } from "@/ledger/domain/facts";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const CREATED_AT = "2026-11-02T12:00:00.000Z";

function user(n: number): MoneyV1["participants"][number] {
  return { kind: "user", userId: uid(n) };
}

function baseMoney(): MoneyV1 {
  return {
    v: 1,
    expenseType: "itemized",
    totalCents: 1000,
    participants: [user(1), user(2)],
    shares: [400, 600],
    payers: [{ participantIndex: 0, amountCents: 1000 }],
    assignmentRoomId: null,
  };
}

function baseContent(): ContentV1 {
  return {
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
      {
        description: "Refrigerante",
        quantityMilliunits: 1000,
        unitPriceCents: 200,
        totalPriceCents: 200,
        icon: null,
      },
    ],
    itemAssignments: null,
    splitMethod: "equal",
  };
}

function baseMetadata(): ExpenseVersionMetadata {
  return {
    kind: "expense_version",
    seq: 1,
    groupId: gid(1),
    expenseId: gid(2),
    versionNo: 1,
    authorId: uid(1),
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [uid(1), uid(2)],
    guestIds: [],
    createdAt: CREATED_AT,
  };
}

function baseSettlementMetadata(): SettlementMetadata {
  return {
    kind: "settlement",
    seq: 1,
    groupId: gid(1),
    settlementId: gid(3),
    operationId: gid(4),
    fromKind: "user",
    fromId: uid(2),
    toUserId: uid(1),
    authorId: uid(2),
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    createdAt: CREATED_AT,
  };
}

let signingKey: CryptoKey;
let publicRaw: Uint8Array;
let otherPublicRaw: Uint8Array;
let epochKey: CryptoKey;
let nextEpochKey: CryptoKey;

beforeAll(async () => {
  const author = await generateIdentityKeyPair();
  const other = await generateIdentityKeyPair();
  signingKey = await importSigningKey(author.privatePkcs8);
  publicRaw = author.publicRaw;
  otherPublicRaw = other.publicRaw;
  epochKey = await importAeadKey(generateSymmetricKeyBytes());
  nextEpochKey = await importAeadKey(generateSymmetricKeyBytes());
});

function flipFirstByte(bytes: Uint8Array): void {
  bytes.set([(bytes[0] ?? 0) ^ 0xff], 0);
}

async function sealVersion(input?: {
  metadata?: Partial<ExpenseVersionMetadata>;
  money?: MoneyV1;
  content?: ExpenseContent;
  prevHash?: Uint8Array;
}): Promise<SealedExpenseVersion> {
  const sealed = await sealExpenseVersion({
    metadata: { ...baseMetadata(), ...input?.metadata },
    money: input?.money ?? baseMoney(),
    content: input?.content ?? baseContent(),
    epochKey,
    signingKey,
    prevHash: input?.prevHash ?? new Uint8Array(32),
  });
  return sealed;
}

describe("expense version seal and open", () => {
  it("round-trips money and content exactly", async () => {
    const envelope = await sealVersion();

    const opened = await openExpenseMoney(envelope, epochKey, publicRaw);
    expect(opened.kind).toBe("expense_version");
    expect(opened.groupId).toBe(gid(1));
    expect(opened.expenseId).toBe(gid(2));
    expect(opened.versionNo).toBe(1);
    expect(opened.authorId).toBe(uid(1));
    expect(opened.authorGeneration).toBe(1);
    expect(opened.epoch).toBe(1);
    expect(opened.schemaVersion).toBe(1);
    expect(opened.lifecycle).toBe("active");
    expect(opened.participantUserIds).toEqual([uid(1), uid(2)]);
    expect(opened.money).toEqual(baseMoney());
    expect(opened.moneyJson).toBe(encodeMoneyV1(baseMoney()));
    expect(opened.signatureValid).toBe(true);
    expect(opened.createdAt).toBe(CREATED_AT);

    const second = await sealExpenseVersion({
      metadata: baseMetadata(),
      money: baseMoney(),
      content: baseContent(),
      epochKey,
      signingKey,
      prevHash: envelope.versionHash,
    });
    const content = await openExpenseContent(second, second.contentCt, epochKey);
    expect(content).toEqual(baseContent());
  });

  it("keeps the envelope at schema version 1 for a bill with a discount", async () => {
    const content: ContentV2 = { ...baseContent(), v: 2, discountCents: 200 };
    const envelope = await sealVersion({ content });
    expect(envelope.schemaVersion).toBe(1);
    expect(await openExpenseContent(envelope, envelope.contentCt, epochKey)).toEqual(content);
  });

  it("recomputes the stored version hash from signed bytes", async () => {
    const envelope = await sealVersion();
    expect(await expenseVersionHash(envelope)).toEqual(envelope.versionHash);
  });

  it("rejects a forged signature with money null", async () => {
    const envelope = await sealVersion();
    flipFirstByte(envelope.signature);

    const opened = await openExpenseMoney(envelope, epochKey, publicRaw);
    expect(opened.money).toBeNull();
    expect(opened.moneyJson).toBeNull();
    expect(opened.signatureValid).toBe(false);
  });

  it("rejects signatures from another identity", async () => {
    const envelope = await sealVersion();

    const opened = await openExpenseMoney(envelope, epochKey, otherPublicRaw);
    expect(opened.money).toBeNull();
    expect(opened.signatureValid).toBe(false);
  });

  it.each([
    ["groupId", (envelope: ExpenseEnvelope) => void (envelope.groupId = gid(9))],
    ["expenseId", (envelope: ExpenseEnvelope) => void (envelope.expenseId = gid(9))],
    ["versionNo", (envelope: ExpenseEnvelope) => void (envelope.versionNo = 2)],
    ["authorId", (envelope: ExpenseEnvelope) => void (envelope.authorId = uid(9))],
    [
      "authorGeneration",
      (envelope: ExpenseEnvelope) => void (envelope.authorGeneration = 2),
    ],
    ["epoch", (envelope: ExpenseEnvelope) => void (envelope.epoch = 2)],
    ["schemaVersion", (envelope: ExpenseEnvelope) => void (envelope.schemaVersion = 2)],
    ["lifecycle", (envelope: ExpenseEnvelope) => void (envelope.lifecycle = "deleted")],
    [
      "participantUserIds",
      (envelope: ExpenseEnvelope) => void (envelope.participantUserIds = [uid(1), uid(9)]),
    ],
    ["contentHash", (envelope: ExpenseEnvelope) => flipFirstByte(envelope.contentHash)],
    ["prevHash", (envelope: ExpenseEnvelope) => flipFirstByte(envelope.prevHash)],
    ["moneyCt", (envelope: ExpenseEnvelope) => flipFirstByte(envelope.moneyCt)],
  ])("rejects a tampered %s", async (_field, tamper) => {
    const envelope = await sealVersion();
    tamper(envelope);

    const opened = await openExpenseMoney(envelope, epochKey, publicRaw);
    expect(opened.money).toBeNull();
    expect(opened.moneyJson).toBeNull();
    expect(opened.signatureValid).toBe(false);
  });

  it("returns the participant list untrusted when the signature fails", async () => {
    const envelope = await sealVersion();
    envelope.participantUserIds = [uid(1), uid(9)];

    const opened = await openExpenseMoney(envelope, epochKey, publicRaw);
    expect(opened.participantUserIds).toEqual([uid(1), uid(9)]);
    expect(opened.signatureValid).toBe(false);
  });

  it("rejects decryption under the wrong epoch key", async () => {
    const envelope = await sealVersion();

    const opened = await openExpenseMoney(envelope, nextEpochKey, publicRaw);
    expect(opened.signatureValid).toBe(false);
    expect(opened.money).toBeNull();
  });

  it("returns null money for an unknown schema version", async () => {
    const envelope = await sealVersion({ metadata: { schemaVersion: 2 } });

    const opened = await openExpenseMoney(envelope, epochKey, publicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money).toBeNull();
    expect(opened.moneyJson).toBeNull();

    await expect(
      openExpenseContent(envelope, envelope.contentCt, epochKey),
    ).rejects.toThrow(CryptoError);
  });

  it("folds a signed version whose money does not decode as money_invalid, not bad_signature", async () => {
    const envelope = await sealVersion({ money: { ...baseMoney(), totalCents: 0 } });

    const opened = await openExpenseMoney(envelope, epochKey, publicRaw);
    expect(opened).toMatchObject({ signatureValid: true, money: null, moneyJson: null });
    expect(foldGroupLedger(gid(1), [opened]).expenses.get(gid(2))?.versions[0])
      .toMatchObject({ valid: false, reason: "money_invalid" });
  });
});

describe("expense content integrity", () => {
  it("rejects content swapped from another version", async () => {
    const version1 = await sealVersion({ metadata: { versionNo: 1 } });
    const version2 = await sealVersion({
      metadata: { versionNo: 2, expenseId: gid(2) },
      prevHash: version1.versionHash,
    });

    await expect(
      openExpenseContent(version1, version2.contentCt, epochKey),
    ).rejects.toThrow(CryptoError);
  });

  it("rejects edited content ciphertext", async () => {
    const envelope = await sealVersion();
    const contentCt = envelope.contentCt;
    flipFirstByte(contentCt);

    await expect(openExpenseContent(envelope, contentCt, epochKey)).rejects.toThrow(
      CryptoError,
    );
  });
});

describe("expense hash chain", () => {
  it("accepts a chain of consecutive versions", async () => {
    const version1 = await sealVersion({ metadata: { versionNo: 1 } });
    const version2 = await sealVersion({
      metadata: { versionNo: 2, seq: 2 },
      prevHash: version1.versionHash,
    });
    const version3 = await sealVersion({
      metadata: { versionNo: 3, seq: 3, lifecycle: "deleted" },
      prevHash: version2.versionHash,
    });

    expect(await verifyExpenseChain([version1])).toBe(true);
    expect(await verifyExpenseChain([version1, version2, version3])).toBe(true);
  });

  it("accepts an empty history", async () => {
    expect(await verifyExpenseChain([])).toBe(true);
  });

  it("rejects a missing version in the middle", async () => {
    const version1 = await sealVersion({ metadata: { versionNo: 1 } });
    const version2 = await sealVersion({
      metadata: { versionNo: 2, seq: 2 },
      prevHash: version1.versionHash,
    });
    const version3 = await sealVersion({
      metadata: { versionNo: 3, seq: 3 },
      prevHash: version2.versionHash,
    });

    expect(await verifyExpenseChain([version1, version3])).toBe(false);
  });

  it("rejects moved versions", async () => {
    const version1 = await sealVersion({ metadata: { versionNo: 1 } });
    const version2 = await sealVersion({
      metadata: { versionNo: 2, seq: 2 },
      prevHash: version1.versionHash,
    });

    expect(await verifyExpenseChain([version2, version1])).toBe(false);
  });

  it("rejects a changed middle version", async () => {
    const version1 = await sealVersion({ metadata: { versionNo: 1 } });
    const version2 = await sealVersion({
      metadata: { versionNo: 2, seq: 2 },
      prevHash: version1.versionHash,
    });
    const version3 = await sealVersion({
      metadata: { versionNo: 3, seq: 3 },
      prevHash: version2.versionHash,
    });
    flipFirstByte(version2.moneyCt);

    expect(await verifyExpenseChain([version1, version2, version3])).toBe(false);
  });

  it("rejects a changed newest version", async () => {
    const version1 = await sealVersion({ metadata: { versionNo: 1 } });
    const version2 = await sealVersion({
      metadata: { versionNo: 2, seq: 2 },
      prevHash: version1.versionHash,
    });
    flipFirstByte(version2.signature);

    expect(await verifyExpenseChain([version1, version2])).toBe(false);
  });

  it("rejects a first version whose prevHash is not all-zero", async () => {
    const envelope = await sealVersion({ prevHash: new Uint8Array(32).fill(1) });
    expect(await verifyExpenseChain([envelope])).toBe(false);
  });
});

describe("settlement seal and open", () => {
  it("round-trips settlement money exactly", async () => {
    const money: SettlementMoneyV1 = { v: 1, amountCents: 5000, allowOverpay: false };
    const envelope = await sealSettlement({
      metadata: baseSettlementMetadata(),
      money,
      epochKey,
      signingKey,
    });

    const opened = await openSettlement({ ...envelope, allowOverpay: false, bill: null }, epochKey, publicRaw);
    expect(opened.kind).toBe("settlement");
    expect(opened.settlementId).toBe(gid(3));
    expect(opened.operationId).toBe(gid(4));
    expect(opened.fromKind).toBe("user");
    expect(opened.fromId).toBe(uid(2));
    expect(opened.toUserId).toBe(uid(1));
    expect(opened.authorId).toBe(uid(2));
    expect(opened.allowOverpay).toBe(false);
    expect(opened.money).toEqual(money);
    expect(opened.signatureValid).toBe(true);
    expect(opened.createdAt).toBe(CREATED_AT);
  });

  it("rejects a settlement amount change", async () => {
    const envelope = await sealSettlement({
      metadata: baseSettlementMetadata(),
      money: { v: 1, amountCents: 5000, allowOverpay: false },
      epochKey,
      signingKey,
    });
    flipFirstByte(envelope.moneyCt);

    const opened = await openSettlement({ ...envelope, allowOverpay: false, bill: null }, epochKey, publicRaw);
    expect(opened.money).toBeNull();
    expect(opened.signatureValid).toBe(false);
  });

  it("rejects a settlement with tampered metadata", async () => {
    const envelope = await sealSettlement({
      metadata: baseSettlementMetadata(),
      money: { v: 1, amountCents: 5000, allowOverpay: false },
      epochKey,
      signingKey,
    });
    envelope.operationId = gid(9);

    const opened = await openSettlement({ ...envelope, allowOverpay: false, bill: null }, epochKey, publicRaw);
    expect(opened.signatureValid).toBe(false);
    expect(opened.money).toBeNull();
  });

  it("rejects a settlement signed by another identity", async () => {
    const envelope = await sealSettlement({
      metadata: baseSettlementMetadata(),
      money: { v: 1, amountCents: 5000, allowOverpay: false },
      epochKey,
      signingKey,
    });

    const opened = await openSettlement({ ...envelope, allowOverpay: false, bill: null }, epochKey, otherPublicRaw);
    expect(opened.signatureValid).toBe(false);
    expect(opened.money).toBeNull();
  });

  it("folds a signed zero-amount settlement as money_invalid, not bad_signature", async () => {
    const envelope = await sealSettlement({
      metadata: baseSettlementMetadata(),
      money: { v: 1, amountCents: 0, allowOverpay: false },
      epochKey,
      signingKey,
    });

    const opened = await openSettlement({ ...envelope, allowOverpay: false, bill: null }, epochKey, publicRaw);
    expect(opened).toMatchObject({ signatureValid: true, money: null });
    expect(foldGroupLedger(gid(1), [opened]).settlements.get(gid(3)))
      .toMatchObject({ valid: false, reason: "money_invalid" });
  });
});

describe("settlement void seal and verify", () => {
  it("verifies a sealed void", async () => {
    const envelope = await sealSettlementVoid({
      metadata: {
        kind: "settlement_void",
        seq: 1,
        groupId: gid(1),
        settlementId: gid(3),
        authorId: uid(1),
        authorGeneration: 1,
        createdAt: CREATED_AT,
      },
      signingKey,
    });

    expect(await verifySettlementVoid(envelope, publicRaw)).toBe(true);
    expect(await verifySettlementVoid(envelope, otherPublicRaw)).toBe(false);
  });

  it("rejects a void with changed signature bytes", async () => {
    const envelope = await sealSettlementVoid({
      metadata: {
        kind: "settlement_void",
        seq: 1,
        groupId: gid(1),
        settlementId: gid(3),
        authorId: uid(1),
        authorGeneration: 1,
        createdAt: CREATED_AT,
      },
      signingKey,
    });
    flipFirstByte(envelope.signature);

    expect(await verifySettlementVoid(envelope, publicRaw)).toBe(false);
  });

  it("rejects a void with tampered metadata", async () => {
    const envelope = await sealSettlementVoid({
      metadata: {
        kind: "settlement_void",
        seq: 1,
        groupId: gid(1),
        settlementId: gid(3),
        authorId: uid(1),
        authorGeneration: 1,
        createdAt: CREATED_AT,
      },
      signingKey,
    });
    envelope.settlementId = gid(9);

    expect(await verifySettlementVoid(envelope, publicRaw)).toBe(false);
  });
});

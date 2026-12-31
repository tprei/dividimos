import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { concatBytes, encodeFields, equalBytes, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { sha256 } from "@/keys/infrastructure/hash";
import { sign, verifySignature } from "@/keys/infrastructure/signing";
import { openSettlementBill, type SealedSettlementBill } from "./settlement-bill";
import {
  decodeContent,
  decodeMoneyV1,
  decodeSettlementMoneyV1,
  encodeContent,
  encodeMoneyV1,
  encodeSettlementMoneyV1,
} from "@/ledger/domain/fact-codec";
import type {
  ExpenseContent,
  DecryptedExpenseVersion,
  DecryptedSettlement,
  MoneyV1,
  SettlementMoneyV1,
} from "@/ledger/domain/facts";

export type ExpenseVersionMetadata = {
  kind: "expense_version";
  seq: number;
  groupId: string;
  expenseId: string;
  versionNo: number;
  authorId: string;
  authorGeneration: number;
  epoch: number;
  schemaVersion: number;
  lifecycle: "active" | "deleted";
  participantUserIds: string[];
  guestIds: string[];
  createdAt: string;
};

// Stored and served separately from the envelope so money-only reads never
// download display content. `contentHash` (inside the signature) lets those
// reads verify the author's signature without it.
export type ExpenseEnvelope = ExpenseVersionMetadata & {
  moneyCt: Uint8Array;
  contentHash: Uint8Array;
  prevHash: Uint8Array;
  signature: Uint8Array;
  versionHash: Uint8Array;
};

export type SealedExpenseVersion = ExpenseEnvelope & { contentCt: Uint8Array };

export type ExpenseVersionSealInput = {
  metadata: ExpenseVersionMetadata;
  money: MoneyV1;
  content: ExpenseContent;
  epochKey: CryptoKey;
  signingKey: CryptoKey;
  prevHash: Uint8Array;
};

export type SettlementMetadata = {
  kind: "settlement";
  seq: number;
  groupId: string;
  settlementId: string;
  operationId: string;
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  authorId: string;
  authorGeneration: number;
  epoch: number;
  schemaVersion: number;
  createdAt: string;
};

export type SettlementEnvelope = SettlementMetadata & {
  moneyCt: Uint8Array;
  signature: Uint8Array;
};

export type StoredSettlementEnvelope = SettlementEnvelope & {
  allowOverpay: boolean;
  bill: SealedSettlementBill | null;
};

export type SettlementSealInput = {
  metadata: SettlementMetadata;
  money: SettlementMoneyV1;
  epochKey: CryptoKey;
  signingKey: CryptoKey;
};

export type SettlementVoidMetadata = {
  kind: "settlement_void";
  seq: number;
  groupId: string;
  settlementId: string;
  authorId: string;
  authorGeneration: number;
  createdAt: string;
};

export type SettlementVoidEnvelope = SettlementVoidMetadata & {
  signature: Uint8Array;
};

export type SettlementVoidSealInput = {
  metadata: SettlementVoidMetadata;
  signingKey: CryptoKey;
};

const MONEY_PART = encodeFields("part", ["money"]);
const CONTENT_PART = encodeFields("part", ["content"]);
const FIRST_VERSION_PREV_HASH = new Uint8Array(32);

function expenseVersionAad(metadata: ExpenseVersionMetadata): Uint8Array {
  return encodeFields("expense-version-aad", [
    metadata.groupId,
    metadata.expenseId,
    metadata.versionNo,
    metadata.authorId,
    metadata.schemaVersion,
    metadata.epoch,
    metadata.lifecycle,
  ]);
}

export async function expenseVersionSignedMessage(input: {
  metadata: ExpenseVersionMetadata;
  moneyHash: Uint8Array;
  contentHash: Uint8Array;
  prevHash: Uint8Array;
}): Promise<Uint8Array> {
  const { metadata } = input;
  return encodeFields("expense-version", [
    metadata.groupId,
    metadata.expenseId,
    metadata.versionNo,
    metadata.authorId,
    metadata.authorGeneration,
    metadata.schemaVersion,
    metadata.epoch,
    metadata.lifecycle,
    [...metadata.participantUserIds].sort().join(","),
    input.moneyHash,
    input.contentHash,
    input.prevHash,
  ]);
}

export function unopenedExpenseVersion(envelope: ExpenseEnvelope): DecryptedExpenseVersion {
  return {
    kind: "expense_version",
    seq: envelope.seq,
    groupId: envelope.groupId,
    expenseId: envelope.expenseId,
    versionNo: envelope.versionNo,
    authorId: envelope.authorId,
    authorGeneration: envelope.authorGeneration,
    epoch: envelope.epoch,
    schemaVersion: envelope.schemaVersion,
    lifecycle: envelope.lifecycle,
    participantUserIds: envelope.participantUserIds,
    guestIds: envelope.guestIds,
    money: null,
    moneyJson: null,
    signatureValid: false,
    createdAt: envelope.createdAt,
  };
}

export async function openExpenseMoney(
  envelope: ExpenseEnvelope,
  epochKey: CryptoKey,
  identityPublicRaw: Uint8Array,
): Promise<DecryptedExpenseVersion> {
  const base = { ...unopenedExpenseVersion(envelope), versionHash: envelope.versionHash };
  const message = await expenseVersionSignedMessage({
    metadata: envelope,
    moneyHash: await sha256(envelope.moneyCt),
    contentHash: envelope.contentHash,
    prevHash: envelope.prevHash,
  });
  if (!(await verifySignature(identityPublicRaw, message, envelope.signature))) {
    return base;
  }
  base.signatureValid = true;
  // An unknown schema version is consistently signed but unreadable here:
  // the money stays null so the fact can never be folded as valid data.
  if (envelope.schemaVersion !== 1) return base;
  try {
    const moneyJson = fromUtf8(
      await aeadOpen(epochKey, envelope.moneyCt, concatBytes(expenseVersionAad(envelope), MONEY_PART)),
    );
    const decoded = decodeMoneyV1(moneyJson);
    if (!decoded.ok) return base;
    base.money = decoded.value;
    base.moneyJson = moneyJson;
    return base;
  } catch {
    base.signatureValid = false;
    return base;
  }
}

export async function sealExpenseVersion(input: ExpenseVersionSealInput): Promise<SealedExpenseVersion> {
  const metadata: ExpenseVersionMetadata = {
    ...input.metadata,
    participantUserIds: [...input.metadata.participantUserIds].sort(),
  };
  const aad = expenseVersionAad(metadata);
  const moneyCt = await aeadSeal(input.epochKey, utf8(encodeMoneyV1(input.money)), concatBytes(aad, MONEY_PART));
  const contentCt = await aeadSeal(input.epochKey, utf8(encodeContent(input.content)), concatBytes(aad, CONTENT_PART));
  const contentHash = await sha256(contentCt);
  const message = await expenseVersionSignedMessage({
    metadata,
    moneyHash: await sha256(moneyCt),
    contentHash,
    prevHash: input.prevHash,
  });
  const signature = await sign(input.signingKey, message);
  const versionHash = await sha256(concatBytes(message, signature));
  return {
    ...metadata,
    moneyCt,
    contentCt,
    contentHash,
    prevHash: input.prevHash,
    signature,
    versionHash,
  };
}

export async function openExpenseContent(
  envelope: ExpenseEnvelope,
  contentCt: Uint8Array,
  epochKey: CryptoKey,
): Promise<ExpenseContent> {
  if (!equalBytes(await sha256(contentCt), envelope.contentHash)) {
    throw new CryptoError("malformed", "content ciphertext does not match the attested content hash");
  }
  if (envelope.schemaVersion !== 1) {
    throw new CryptoError("unsupported", "expense content schema version is not supported");
  }
  const json = fromUtf8(await aeadOpen(epochKey, contentCt, concatBytes(expenseVersionAad(envelope), CONTENT_PART)));
  const decoded = decodeContent(json);
  if (!decoded.ok) {
    throw new CryptoError("malformed", "expense content failed canonical decode");
  }
  return decoded.value;
}

export async function expenseVersionHash(envelope: ExpenseEnvelope): Promise<Uint8Array> {
  const message = await expenseVersionSignedMessage({
    metadata: envelope,
    moneyHash: await sha256(envelope.moneyCt),
    contentHash: envelope.contentHash,
    prevHash: envelope.prevHash,
  });
  return sha256(concatBytes(message, envelope.signature));
}

// Display-only history check (fold balances never depend on it). Every
// envelope's version hash is recomputed from its signed bytes, so any changed,
// moved or missing version breaks the chain, including the newest entry.
export async function verifyExpenseChain(envelopes: readonly ExpenseEnvelope[]): Promise<boolean> {
  let previousHash: Uint8Array = FIRST_VERSION_PREV_HASH;
  let previousVersionNo: number | null = null;
  for (const envelope of envelopes) {
    const versionHash = await expenseVersionHash(envelope);
    if (
      !equalBytes(envelope.prevHash, previousHash) ||
      !equalBytes(envelope.versionHash, versionHash) ||
      (previousVersionNo !== null && envelope.versionNo !== previousVersionNo + 1)
    ) {
      return false;
    }
    previousHash = versionHash;
    previousVersionNo = envelope.versionNo;
  }
  return true;
}

function settlementAad(metadata: SettlementMetadata): Uint8Array {
  return encodeFields("settlement-aad", [
    metadata.groupId,
    metadata.settlementId,
    metadata.operationId,
    metadata.fromKind,
    metadata.fromId,
    metadata.toUserId,
    metadata.authorId,
    metadata.schemaVersion,
    metadata.epoch,
  ]);
}

export async function settlementSignedMessage(
  metadata: SettlementMetadata,
  moneyHash: Uint8Array,
): Promise<Uint8Array> {
  return encodeFields("settlement", [
    metadata.groupId,
    metadata.settlementId,
    metadata.operationId,
    metadata.fromKind,
    metadata.fromId,
    metadata.toUserId,
    metadata.authorId,
    metadata.authorGeneration,
    metadata.schemaVersion,
    metadata.epoch,
    moneyHash,
  ]);
}

export async function sealSettlement(input: SettlementSealInput): Promise<SettlementEnvelope> {
  const moneyCt = await aeadSeal(
    input.epochKey,
    utf8(encodeSettlementMoneyV1(input.money)),
    settlementAad(input.metadata),
  );
  const signature = await sign(input.signingKey, await settlementSignedMessage(input.metadata, await sha256(moneyCt)));
  return { ...input.metadata, moneyCt, signature };
}

export async function openSettlement(
  envelope: StoredSettlementEnvelope,
  epochKey: CryptoKey,
  identityPublicRaw: Uint8Array,
): Promise<DecryptedSettlement> {
  const base: DecryptedSettlement = {
    kind: "settlement",
    seq: envelope.seq,
    groupId: envelope.groupId,
    settlementId: envelope.settlementId,
    operationId: envelope.operationId,
    fromKind: envelope.fromKind,
    fromId: envelope.fromId,
    toUserId: envelope.toUserId,
    authorId: envelope.authorId,
    authorGeneration: envelope.authorGeneration,
    epoch: envelope.epoch,
    schemaVersion: envelope.schemaVersion,
    allowOverpay: envelope.allowOverpay,
    money: null,
    signatureValid: false,
    createdAt: envelope.createdAt,
  };
  const message = await settlementSignedMessage(envelope, await sha256(envelope.moneyCt));
  if (!(await verifySignature(identityPublicRaw, message, envelope.signature))) {
    return base;
  }
  base.signatureValid = true;
  if (envelope.schemaVersion !== 1) return base;
  try {
    const json = fromUtf8(await aeadOpen(epochKey, envelope.moneyCt, settlementAad(envelope)));
    const decoded = decodeSettlementMoneyV1(json);
    if (!decoded.ok) return base;
    base.money = decoded.value;
  } catch {
    base.signatureValid = false;
    return base;
  }
  if (envelope.bill !== null) {
    base.billExpenseId = await openSettlementBill({
      scope: envelope,
      sealed: envelope.bill,
      epochKey,
      identityPublicRaw,
    });
  }
  return base;
}

export function settlementVoidMessage(metadata: SettlementVoidMetadata): Uint8Array {
  return encodeFields("settlement-void", [
    metadata.groupId,
    metadata.settlementId,
    metadata.authorId,
    metadata.authorGeneration,
  ]);
}

export async function sealSettlementVoid(input: SettlementVoidSealInput): Promise<SettlementVoidEnvelope> {
  const signature = await sign(input.signingKey, settlementVoidMessage(input.metadata));
  return { ...input.metadata, signature };
}

export async function verifySettlementVoid(
  envelope: SettlementVoidEnvelope,
  identityPublicRaw: Uint8Array,
): Promise<boolean> {
  return verifySignature(identityPublicRaw, settlementVoidMessage(envelope), envelope.signature);
}

import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { sha256 } from "@/keys/infrastructure/hash";
import { sign, verifySignature } from "@/keys/infrastructure/signing";
import { decodeSettlementBillV1, encodeSettlementBillV1 } from "@/ledger/domain/fact-codec";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

export type SettlementBillScope = {
  groupId: string;
  settlementId: string;
  authorId: string;
  authorGeneration: number;
  epoch: number;
};

export type SealedSettlementBill = { ct: Uint8Array; signature: Uint8Array };

function billAad({ groupId, settlementId, authorId, epoch }: SettlementBillScope): Uint8Array {
  return encodeFields("settlement-bill-aad", [groupId, settlementId, authorId, epoch]);
}

export async function settlementBillSignedMessage(scope: SettlementBillScope, ct: Uint8Array): Promise<Uint8Array> {
  const { groupId, settlementId, authorId, authorGeneration, epoch } = scope;
  return encodeFields("settlement-bill", [
    groupId, settlementId, authorId, authorGeneration, epoch, await sha256(ct),
  ]);
}

export async function sealSettlementBill(input: {
  scope: SettlementBillScope;
  expenseId: string;
  epochKey: CryptoKey;
  signingKey: CryptoKey;
}): Promise<SealedSettlementBill> {
  const { scope, expenseId, epochKey, signingKey } = input;
  const ct = await aeadSeal(epochKey, utf8(encodeSettlementBillV1({ v: 1, expenseId })), billAad(scope));
  return { ct, signature: await sign(signingKey, await settlementBillSignedMessage(scope, ct)) };
}

export async function openSettlementBill(input: {
  scope: SettlementBillScope;
  sealed: SealedSettlementBill;
  epochKey: CryptoKey;
  identityPublicRaw: Uint8Array;
}): Promise<string | undefined> {
  const { scope, sealed, epochKey, identityPublicRaw } = input;
  const message = await settlementBillSignedMessage(scope, sealed.ct);
  if (!(await verifySignature(identityPublicRaw, message, sealed.signature))) return undefined;
  try {
    const bill = decodeSettlementBillV1(fromUtf8(await aeadOpen(epochKey, sealed.ct, billAad(scope))));
    return bill.ok ? bill.value.expenseId : undefined;
  } catch (error) {
    if (error instanceof CryptoError) return undefined;
    throw error;
  }
}

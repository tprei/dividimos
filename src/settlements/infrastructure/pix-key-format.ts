import { z } from "zod/mini";
import { maskPixKey, validatePixKey } from "@/settlements/domain/pix-code";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { WireString } from "@/shared/kernel/wire";
import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { canonicalRecord, capsuleFields } from "@/shared/kernel/canonical-record";
import { CryptoError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";

/** What a device seals under its own self-data key, or under a group epoch. */
export type PixVaultV1 = { v: 1; type: PixKeyType; key: string };

const VAULT_KEYS = ["v", "type", "key"] as const;
const KEY_TYPES: readonly PixKeyType[] = ["cpf", "email", "phone", "random"];
const PixFields = z.object({ type: z.enum(KEY_TYPES), key: WireString });

export function ownPixAad(userId: string, generation: number): Uint8Array {
  return encodeFields("pix-own", [userId, generation]);
}

export function groupPixAad(input: { groupId: string; userId: string; epoch: number }): Uint8Array {
  return encodeFields("pix-group", [input.groupId, input.userId, input.epoch]);
}

export function pixHint(pix: PixVaultV1): string {
  return maskPixKey(pix.key);
}

function decodeVaultJson(bytes: Uint8Array): PixVaultV1 {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError("malformed", "pix vault is not JSON");
  }
  const record = canonicalRecord(raw, VAULT_KEYS, "pix vault");
  if (record.v !== 1) throw new CryptoError("unsupported", "pix vault schema is not v1");
  const fields = capsuleFields(PixFields, record, "pix vault");
  if (!validatePixKey(fields.key, fields.type)) {
    throw new CryptoError("malformed", "pix vault key is not a valid key of its type");
  }
  return { v: 1, type: fields.type, key: fields.key };
}

function encodeVaultJson(pix: PixVaultV1): Uint8Array {
  const canonical = utf8(JSON.stringify({ v: 1, type: pix.type, key: pix.key }));
  decodeVaultJson(canonical);
  return canonical;
}

export async function sealOwnPix(account: UnlockedAccount, value: PixVaultV1): Promise<Uint8Array> {
  return aeadSeal(account.selfDataKey, encodeVaultJson(value), ownPixAad(account.userId, account.generation));
}

export async function openOwnPix(account: UnlockedAccount, ct: Uint8Array): Promise<PixVaultV1> {
  return decodeVaultJson(
    await aeadOpen(account.selfDataKey, ct, ownPixAad(account.userId, account.generation)),
  );
}

export async function sealGroupPix(input: {
  groupId: string;
  userId: string;
  epoch: number;
  key: CryptoKey;
  pix: PixVaultV1;
}): Promise<Uint8Array> {
  return aeadSeal(
    input.key,
    encodeVaultJson(input.pix),
    groupPixAad({ groupId: input.groupId, userId: input.userId, epoch: input.epoch }),
  );
}

export async function openGroupPix(input: {
  groupId: string;
  userId: string;
  epoch: number;
  key: CryptoKey;
  ct: Uint8Array;
}): Promise<PixVaultV1> {
  return decodeVaultJson(
    await aeadOpen(
      input.key,
      input.ct,
      groupPixAad({ groupId: input.groupId, userId: input.userId, epoch: input.epoch }),
    ),
  );
}

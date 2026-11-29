import { maskPixKey, validatePixKey } from "@/lib/pix";
import type { PixKeyType } from "@/types";
import { aeadOpen, aeadSeal } from "./aead";
import { encodeFields, fromUtf8, utf8 } from "./bytes";
import { E2eeError } from "./errors";
import type { UnlockedAccount } from "./keystore";

/** What a device seals under its own self-data key, or under a group epoch. */
export type PixVaultV1 = { v: 1; type: PixKeyType; key: string };

const VAULT_KEYS = ["v", "type", "key"] as const;
const KEY_TYPES: readonly PixKeyType[] = ["cpf", "email", "phone", "random"];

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
    throw new E2eeError("malformed", "pix vault is not JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new E2eeError("malformed", "pix vault is not an object");
  }
  const keys = Object.keys(raw);
  if (keys.length !== 3 || !keys.every((key, index) => key === VAULT_KEYS[index])) {
    throw new E2eeError("malformed", "pix vault keys are not exactly the canonical three");
  }
  const record = raw as Record<string, unknown>;
  if (record.v !== 1) throw new E2eeError("unsupported", "pix vault schema is not v1");
  const type = record.type;
  if (typeof type !== "string" || !KEY_TYPES.includes(type as PixKeyType)) {
    throw new E2eeError("malformed", "pix vault type is unknown");
  }
  const key = record.key;
  if (typeof key !== "string" || !validatePixKey(key, type as PixKeyType)) {
    throw new E2eeError("malformed", "pix vault key is not a valid key of its type");
  }
  return { v: 1, type: type as PixKeyType, key };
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

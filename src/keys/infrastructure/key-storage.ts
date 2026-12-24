import { z } from "zod/mini";
import { JsNumber } from "@/shared/kernel/storage-wire";
import { WireString } from "@/shared/kernel/wire";
import { aeadOpen, aeadSeal, importAeadKey } from "./encryption";
import { asBufferSource, encodeFields, fromBase64Url } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { importDecryptionKey } from "./key-wrapping";
import { importSigningKey } from "./signing";
import {
  type AccountBundle,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  deriveVendorDataKeyBytes,
  parseAccountBundle,
} from "./labels";
import type { StoredAccount } from "@/keys/infrastructure/key-database";
import {
  ACCOUNT_STORE,
  Bytes,
  connect,
  deviceKey,
  readValue,
  requireOwnerId,
  requirePositiveInteger,
  runExclusive,
  writeRow,
} from "@/keys/infrastructure/key-database";

export type UnlockedAccount = {
  userId: string;
  generation: number;
  identityPublicRaw: Uint8Array;
  encryptionPublicRaw: Uint8Array;
  signingKey: CryptoKey;
  decryptionKey: CryptoKey;
  selfDataKey: CryptoKey;
  vendorDataKey: CryptoKey;
  receiptDigestKey: Uint8Array;
};

const AccountRecord = z.object({
  userId: WireString,
  generation: JsNumber,
  sealedBundle: Bytes,
  superseded: z.optional(z.unknown()),
});
function accountAad(userId: string): Uint8Array {
  return encodeFields("keystore-account", [userId]);
}

async function publicRawFromPkcs8(
  privatePkcs8: Uint8Array,
  algorithm: "Ed25519" | "X25519",
): Promise<Uint8Array> {
  // The private key is imported extractable only for this JWK export and
  // dropped here; the keys handed out below are imported non-extractable.
  const temporary = await globalThis.crypto.subtle.importKey(
    "pkcs8",
    asBufferSource(privatePkcs8),
    { name: algorithm },
    true,
    algorithm === "Ed25519" ? ["sign"] : ["deriveBits"],
  );
  const jwk = await globalThis.crypto.subtle.exportKey("jwk", temporary);
  if (typeof jwk.x !== "string") {
    throw new CryptoError("malformed", `${algorithm} private key has no public coordinate`);
  }
  return fromBase64Url(jwk.x);
}

type VerifiedBundle = { bundle: Uint8Array; parsed: AccountBundle };

async function readStoredAccount(database: IDBDatabase, userId: string): Promise<StoredAccount | null> {
  const stored = await readValue(database, ACCOUNT_STORE, userId);
  if (stored === undefined) return null;
  const row = AccountRecord.safeParse(stored);
  if (!row.success) {
    throw new CryptoError("malformed", "account record is malformed");
  }
  if (row.data.userId !== userId) {
    throw new CryptoError("malformed", "account record does not match its key");
  }
  return {
    userId,
    generation: row.data.generation,
    sealedBundle: row.data.sealedBundle,
    superseded: row.data.superseded === true,
  };
}

async function openStoredBundle(userId: string): Promise<VerifiedBundle | null> {
  const database = await connect(userId);
  const row = await readStoredAccount(database, userId);
  if (row === null || row.superseded) return null;
  const bundle = await aeadOpen(await deviceKey(userId), row.sealedBundle, accountAad(userId));
  const parsed = parseAccountBundle(bundle);
  if (parsed.userId !== userId || parsed.generation !== row.generation) {
    throw new CryptoError("malformed", "account bundle does not match its stored row");
  }
  return { bundle, parsed };
}

async function unlockAccount(parsed: AccountBundle): Promise<UnlockedAccount> {
  const [
    identityPublicRaw,
    encryptionPublicRaw,
    selfDataKeyBytes,
    receiptDigestKey,
    vendorDataKeyBytes,
    signingKey,
    decryptionKey,
  ] = await Promise.all([
    publicRawFromPkcs8(parsed.identityPkcs8, "Ed25519"),
    publicRawFromPkcs8(parsed.encryptionPkcs8, "X25519"),
    deriveSelfDataKeyBytes(parsed.identityPkcs8, parsed.userId),
    deriveReceiptDigestKeyBytes(parsed.identityPkcs8, parsed.userId),
    deriveVendorDataKeyBytes(parsed.vendorDataSeed),
    importSigningKey(parsed.identityPkcs8),
    importDecryptionKey(parsed.encryptionPkcs8),
  ]);
  const selfDataKey = await importAeadKey(selfDataKeyBytes);
  const vendorDataKey = await importAeadKey(vendorDataKeyBytes);
  return {
    userId: parsed.userId,
    generation: parsed.generation,
    identityPublicRaw,
    encryptionPublicRaw,
    signingKey,
    decryptionKey,
    selfDataKey,
    vendorDataKey,
    receiptDigestKey,
  };
}

export async function validateAccountBundle(bundle: Uint8Array): Promise<UnlockedAccount> {
  return unlockAccount(parseAccountBundle(bundle));
}

export function saveAccountBundle(input: {
  userId: string;
  generation: number;
  bundle: Uint8Array;
}): Promise<void> {
  return runExclusive(input.userId, async () => {
    requireOwnerId(input.userId);
    requirePositiveInteger(input.generation, "account generation");
    if (!(input.bundle instanceof Uint8Array)) {
      throw new CryptoError("malformed", "account bundle must be bytes");
    }
    const parsed = parseAccountBundle(input.bundle);
    if (parsed.userId !== input.userId || parsed.generation !== input.generation) {
      throw new CryptoError("malformed", "account bundle does not match the row being saved");
    }
    const database = await connect(input.userId);
    const sealedBundle = await aeadSeal(
      await deviceKey(input.userId),
      input.bundle,
      accountAad(input.userId),
    );
    await writeRow(database, ACCOUNT_STORE, {
      userId: input.userId,
      generation: input.generation,
      sealedBundle,
      superseded: false,
    });
  });
}

export function loadAccount(userId: string): Promise<UnlockedAccount | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const stored = await openStoredBundle(userId);
    return stored ? unlockAccount(stored.parsed) : null;
  });
}

export function exportAccountBundle(userId: string): Promise<Uint8Array | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const stored = await openStoredBundle(userId);
    return stored ? stored.bundle : null;
  });
}

/** Marks the stored copy of `generation` superseded; a different generation stays as stored. */
export function markAccountSuperseded(input: { userId: string; generation: number }): Promise<void> {
  return runExclusive(input.userId, async () => {
    requireOwnerId(input.userId);
    requirePositiveInteger(input.generation, "account generation");
    const database = await connect(input.userId);
    const row = await readStoredAccount(database, input.userId);
    if (row === null || row.superseded || row.generation !== input.generation) return;
    await writeRow(database, ACCOUNT_STORE, { ...row, superseded: true });
  });
}


import type { SupabaseClient } from "@supabase/supabase-js";
import { importAeadKey } from "@/lib/e2ee/aead";
import { equalBytes, fromPgBytea, toBase64Url, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { sha256 } from "@/lib/e2ee/hash";
import { importDecryptionKey } from "@/lib/e2ee/hpke";
import { importSigningKey } from "@/lib/e2ee/identity";
import {
  accountBundleBytes,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  deriveVendorDataKeyBytes,
} from "@/lib/e2ee/labels";
import type { ValidationResult } from "@/lib/expense-money";
import { LedgerError, codeFromMessage } from "@/lib/sync/errors";
import { decodeDirectoryKeyRows, decodeRegisteredKeys } from "@/lib/sync/key-directory-wire";
import type { Database } from "@/types/database";
import type { WireIssue } from "@/types/ledger";
import { deriveTestActorGenerationKeys } from "./e2ee-actor-keys";

export type ActorSession = { userId: string; client: SupabaseClient<Database>; seed: Uint8Array; generation?: number };

export type ActorAccount = {
  generation: number;
  identityPublicRaw: Uint8Array;
  encryptionPublicRaw: Uint8Array;
  signingKey: CryptoKey;
  decryptionKey: CryptoKey;
  selfDataKey: CryptoKey;
  vendorDataKey: CryptoKey;
  receiptDigestKey: Uint8Array;
  bundle: string;
};

export type ActorAccountOpenings = Map<string, { session: ActorSession; account: Promise<ActorAccount> }>;

export function actorRpcValue<T>(
  result: { data: unknown; error: { message: string } | null },
  decode: (raw: unknown) => ValidationResult<T, WireIssue>,
): T {
  if (result.error !== null) throw new LedgerError(codeFromMessage(result.error.message), { cause: result.error });
  const parsed = decode(result.data);
  if (!parsed.ok) throw new LedgerError("invalid_wire", { cause: parsed.issue });
  return parsed.value;
}

export function actorRpcVoid({ error }: { error: { message: string } | null }): void {
  if (error !== null) throw new LedgerError(codeFromMessage(error.message), { cause: error });
}

export async function openActorAccount(session: ActorSession, openings: ActorAccountOpenings): Promise<ActorAccount> {
  const inFlight = openings.get(session.userId);
  if (inFlight !== undefined) {
    if (inFlight.session === session) return inFlight.account;
    await inFlight.account.catch(() => undefined);
    return openActorAccount(session, openings);
  }
  const account = readOrRegisterActorAccount(session);
  openings.set(session.userId, { session, account });
  try {
    return await account;
  } finally {
    openings.delete(session.userId);
  }
}

async function readOrRegisterActorAccount(session: ActorSession): Promise<ActorAccount> {
  const { userId, client, seed } = session;
  const { data: { user }, error } = await client.auth.getUser();
  if (error !== null || user?.id !== userId) throw new LedgerError("unauthenticated", { cause: error });
  const rows = actorRpcValue(await client.rpc("get_account_keys", { p_user_ids: [userId] }), decodeDirectoryKeyRows);
  const active = rows.find((row) => row.userId === userId && row.supersededAt === null);
  const generation = active?.generation ?? 1;
  if ((session.generation !== undefined && session.generation !== generation) || (active === undefined && rows.length > 0)) {
    throw new LedgerError("stale_account_key");
  }
  const { identity, encryption } = await deriveTestActorGenerationKeys({ seed, userId, generation });
  if (active === undefined) {
    const registered = actorRpcValue(await client.rpc("register_account_keys", {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: "Navegador de teste",
    }), decodeRegisteredKeys);
    if (registered.generation !== generation) throw new LedgerError("stale_account_key");
  } else if (!equalBytes(fromPgBytea(active.identityPublicKey), identity.publicRaw) ||
    !equalBytes(fromPgBytea(active.encryptionPublicKey), encryption.publicRaw)) {
    throw new LedgerError("identity_changed");
  }
  const [signingKey, decryptionKey, selfDataKey, receiptDigestKey] = await Promise.all([
    importSigningKey(identity.privatePkcs8),
    importDecryptionKey(encryption.privatePkcs8),
    importAeadKey(await deriveSelfDataKeyBytes(identity.privatePkcs8, userId)),
    deriveReceiptDigestKeyBytes(identity.privatePkcs8, userId),
  ]);
  const vendorDataSeed = await sha256(utf8(`e2ee-actor-vendor:${userId}`));
  const vendorDataKey = await importAeadKey(await deriveVendorDataKeyBytes(vendorDataSeed));
  return {
    generation,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey,
    decryptionKey,
    selfDataKey,
    vendorDataKey,
    receiptDigestKey,
    bundle: toBase64Url(
      accountBundleBytes(userId, generation, identity.privatePkcs8, encryption.privatePkcs8, vendorDataSeed),
    ),
  };
}

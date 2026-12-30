import type { SupabaseClient } from "@supabase/supabase-js";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { equalBytes, fromPgBytea, toBase64Url, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import type { GroupProfileV1 } from "@/groups/domain/group-profile";
import { sha256 } from "@/keys/infrastructure/hash";
import { importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { importSigningKey } from "@/keys/infrastructure/signing";
import {
  accountBundleBytes,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  deriveVendorDataKeyBytes,
} from "@/keys/infrastructure/labels";
import type { ValidationResult } from "@/shared/kernel/result";
import {
  decodeSealedGroupLedgerMetadata,
  type SealedGroupLedgerMetadata,
} from "@/groups/infrastructure/group-metadata-wire";
import { RequestError, codeFromMessage } from "@/shared/kernel/request-error";
import { decodeDirectoryKeyRows, decodeRegisteredKeys } from "@/keys/infrastructure/key-directory-wire";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { Database } from "@/shared/backend/database";
import type { WireIssue } from "@/shared/kernel/wire";
import type { E2eeActor } from "./e2ee-actor";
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
  if (result.error !== null) throw new RequestError(codeFromMessage(result.error.message), { cause: result.error });
  const parsed = decode(result.data);
  if (!parsed.ok) throw new RequestError("invalid_wire", { cause: parsed.issue });
  return parsed.value;
}

export function actorRpcVoid({ error }: { error: { message: string } | null }): void {
  if (error !== null) throw new RequestError(codeFromMessage(error.message), { cause: error });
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
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error !== null || user?.id !== userId) throw new RequestError("unauthenticated", { cause: error });
  const rows = actorRpcValue(await client.rpc("get_account_keys", { p_user_ids: [userId] }), decodeDirectoryKeyRows);
  const active = rows.find((row) => row.userId === userId && row.supersededAt === null);
  const generation = active?.generation ?? 1;
  if (
    (session.generation !== undefined && session.generation !== generation) ||
    (active === undefined && rows.length > 0)
  ) {
    throw new RequestError("stale_account_key");
  }
  const { identity, encryption } = await deriveTestActorGenerationKeys({ seed, userId, generation });
  if (active === undefined) {
    const registered = actorRpcValue(
      await client.rpc("register_account_keys", {
        p_identity_public_key: toPgBytea(identity.publicRaw),
        p_encryption_public_key: toPgBytea(encryption.publicRaw),
        p_device_label: "Navegador de teste",
      }),
      decodeRegisteredKeys,
    );
    if (registered.generation !== generation) throw new RequestError("stale_account_key");
  } else if (
    !equalBytes(fromPgBytea(active.identityPublicKey), identity.publicRaw) ||
    !equalBytes(fromPgBytea(active.encryptionPublicKey), encryption.publicRaw)
  ) {
    throw new RequestError("identity_changed");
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

export async function readGroupLedgerMetadata(
  client: SupabaseClient<Database>,
  groupId: string,
): Promise<SealedGroupLedgerMetadata> {
  return actorRpcValue(
    await client.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
    decodeSealedGroupLedgerMetadata,
  );
}

/**
 * The group's ledger metadata with its profile opened by the actor's own keys, shaped the way the
 * store shapes it: a direct message takes its counterparty's name.
 */
export async function openActorGroupMetadata(
  actor: E2eeActor,
  groupId: string,
): Promise<Omit<OpenedGroupMetadata, "lastMessage">> {
  const sealed = await readGroupLedgerMetadata(actor.client, groupId);
  const identity: Pick<GroupProfileV1, "name" | "avatar"> =
    sealed.profile === null
      ? { name: sealed.dmCounterparty?.name ?? "Conversa", avatar: { kind: "initials" } }
      : await actor.openGroupProfileWire(groupId, sealed.profile);
  return {
    dmCounterparty: sealed.dmCounterparty,
    dmState: sealed.dmState,
    members: sealed.members,
    lastEventId: sealed.lastEventId,
    unreadCount: sealed.unreadCount,
    lastActivityAt: sealed.lastActivityAt,
    archivedAt: sealed.archivedAt,
    financialHistorySharedAt: sealed.financialHistorySharedAt,
    formerMembers: sealed.formerMembers,
    group: { ...sealed.group, name: identity.name },
    overview: { avatar: identity.avatar },
  };
}

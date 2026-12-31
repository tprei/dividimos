import type { SealedChatLive } from "@/groups/infrastructure/message-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";

export type SendArgs = Record<"p_client_id" | "p_group_id" | "p_ct" | "p_commitment" | "p_signature", string> &
  Record<"p_epoch" | "p_sender_generation", number>;

/** The row the server commits for a send: the sent envelope under the identity given here. */
export function sealedRow(args: SendArgs, stored: { id: string; senderId: string; createdAt: string }): SealedChatLive {
  return {
    ...stored,
    groupId: args.p_group_id,
    clientId: args.p_client_id,
    sender: null,
    erased: false,
    epoch: args.p_epoch,
    senderGeneration: args.p_sender_generation,
    ct: args.p_ct,
    commitment: args.p_commitment,
    signature: args.p_signature,
  };
}

export const tombstoneOf = (row: SealedChatLive) => ({
  ...row,
  erased: true,
  epoch: null,
  senderGeneration: null,
  ct: null,
  commitment: null,
  signature: null,
});

export const reply = (data: unknown) => ({ data, error: null, status: 200 });
export const refuse = (message: string, status = 400) => ({ data: null, error: { message }, status });

/** An unlocked account with a new signing identity; `key` (all ones) opens both its messages and its own data. */
export async function fixedKeyAccount(
  userId: string,
  vendorKeyByte: number,
): Promise<{ account: UnlockedAccount; key: CryptoKey }> {
  const [identity, key, vendorDataKey] = await Promise.all([
    generateIdentityKeyPair(),
    importAeadKey(new Uint8Array(32).fill(1)),
    importAeadKey(new Uint8Array(32).fill(vendorKeyByte)),
  ]);
  return {
    account: {
      userId,
      generation: 1,
      identityPublicRaw: identity.publicRaw,
      signingKey: await importSigningKey(identity.privatePkcs8),
      decryptionKey: key,
      encryptionPublicRaw: new Uint8Array(32),
      selfDataKey: key,
      receiptDigestKey: new Uint8Array(32),
      vendorDataKey,
    },
    key,
  };
}

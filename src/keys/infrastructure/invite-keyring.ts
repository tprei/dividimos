import { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "./encryption";
import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  inviteKeyringAad,
  keyringPayloadBytes,
  parseKeyringPayload,
  type KeyringEpochKey,
} from "./labels";

const EPOCH_KEY_LENGTH = 32;

/**
 * Seals every epoch key of a group under a link key, a fresh one unless given.
 * What makes the key only travels in the invite URL's fragment, so the server
 * stores a blob it cannot open and anyone holding the full link can read the
 * group.
 */
export async function sealInviteKeyring(
  groupId: string,
  epochs: readonly KeyringEpochKey[],
  linkKey: Uint8Array = generateSymmetricKeyBytes(),
): Promise<{ linkKey: Uint8Array; sealed: Uint8Array }> {
  requireEpochsFromOne(epochs);
  const sealed = await aeadSeal(
    await importAeadKey(linkKey),
    keyringPayloadBytes(groupId, epochs),
    inviteKeyringAad(groupId),
  );
  return { linkKey, sealed };
}

export async function openInviteKeyring(
  groupId: string,
  linkKey: Uint8Array,
  sealed: Uint8Array,
): Promise<KeyringEpochKey[]> {
  const payload = parseKeyringPayload(
    await aeadOpen(await importAeadKey(linkKey), sealed, inviteKeyringAad(groupId)),
  );
  if (payload.groupId !== groupId) {
    throw new CryptoError("malformed", "invite keyring names another group");
  }
  requireEpochsFromOne(payload.epochs);
  return payload.epochs;
}

function requireEpochsFromOne(epochs: readonly KeyringEpochKey[]): void {
  if (epochs.length === 0) throw new CryptoError("malformed", "invite keyring holds no epoch");
  epochs.forEach((entry, index) => {
    if (entry.epoch !== index + 1 || entry.key.length !== EPOCH_KEY_LENGTH) {
      throw new CryptoError("malformed", "invite keyring epochs must run from 1 with 32-byte keys");
    }
  });
}

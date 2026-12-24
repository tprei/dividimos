import { storedEpochsForUse } from "@/keys/application/epoch-keys";
import type { TrustedKey } from "@/keys/application/trusted-keys";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { type KeyringEpochKey, KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { utf8, toPgBytea } from "@/shared/kernel/bytes";

export type WrapInput = {
  epoch: number;
  recipientId: string;
  recipientGeneration: number;
  sealed: string;
};

export async function wrapEpochsFor(input: {
  groupId: string;
  recipient: TrustedKey;
  epochs: number[];
}): Promise<WrapInput[]> {
  return sealEpochWraps(input.groupId, input.recipient, await storedEpochsForUse(input.groupId, input.epochs));
}

export async function sealEpochWraps(
  groupId: string,
  recipient: Pick<TrustedKey, "userId" | "generation" | "encryptionPublicRaw">,
  epochs: KeyringEpochKey[],
): Promise<WrapInput[]> {
  const wraps: WrapInput[] = [];
  for (const { epoch, key } of epochs) {
    const sealed = await hpkeSeal({
      recipientPublicRaw: recipient.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(groupId, epoch, recipient.userId, recipient.generation),
      plaintext: key,
    });
    wraps.push({
      epoch,
      recipientId: recipient.userId,
      recipientGeneration: recipient.generation,
      sealed: toPgBytea(sealed),
    });
  }
  return wraps;
}

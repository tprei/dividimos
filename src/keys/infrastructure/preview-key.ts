import { importAeadKey } from "@/keys/infrastructure/encryption";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { hkdfSha256 } from "@/keys/infrastructure/hash";
import { pushPreviewSalt, pushPreviewInfo } from "@/keys/infrastructure/labels";

export async function deriveWebPushPreviewKey(input: {
  epochKeyRaw: Uint8Array;
  groupId: string;
  epoch: number;
}): Promise<CryptoKey> {
  if (input.epochKeyRaw.length !== 32) {
    throw new CryptoError("malformed", "epoch key must be 32 bytes");
  }
  const material = await hkdfSha256({
    ikm: input.epochKeyRaw,
    salt: pushPreviewSalt(input.groupId, input.epoch),
    info: pushPreviewInfo(),
    length: 32,
  });
  return importAeadKey(material);
}

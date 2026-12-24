import { importAeadKey } from "@/lib/e2ee/aead";
import { E2eeError } from "@/lib/e2ee/errors";
import { hkdfSha256 } from "@/lib/e2ee/hash";
import { pushPreviewSalt, pushPreviewInfo } from "@/lib/e2ee/labels";

export async function deriveWebPushPreviewKey(input: {
  epochKeyRaw: Uint8Array;
  groupId: string;
  epoch: number;
}): Promise<CryptoKey> {
  if (input.epochKeyRaw.length !== 32) {
    throw new E2eeError("malformed", "epoch key must be 32 bytes");
  }
  const material = await hkdfSha256({
    ikm: input.epochKeyRaw,
    salt: pushPreviewSalt(input.groupId, input.epoch),
    info: pushPreviewInfo(),
    length: 32,
  });
  return importAeadKey(material);
}

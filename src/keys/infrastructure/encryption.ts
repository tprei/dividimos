import { asBufferSource, concatBytes } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { randomBytes } from "./hash";

const IV_LENGTH = 12;
const KEY_LENGTH = 32;
const TAG_LENGTH = 16;

export function generateSymmetricKeyBytes(): Uint8Array {
  return randomBytes(KEY_LENGTH);
}

export async function importAeadKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== KEY_LENGTH) {
    throw new CryptoError("malformed", "AES-GCM key must be 32 bytes");
  }
  return globalThis.crypto.subtle.importKey("raw", asBufferSource(raw), { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function aeadSeal(
  key: CryptoKey,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const iv = randomBytes(IV_LENGTH);
  const ciphertext = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: asBufferSource(iv),
        additionalData: asBufferSource(aad),
        tagLength: 128,
      },
      key,
      asBufferSource(plaintext),
    ),
  );
  return concatBytes(iv, ciphertext);
}

export async function aeadOpen(
  key: CryptoKey,
  sealed: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (sealed.length < IV_LENGTH + TAG_LENGTH) {
    throw new CryptoError("decrypt_failed", "sealed payload too short");
  }
  try {
    return new Uint8Array(
      await globalThis.crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.slice(0, IV_LENGTH),
          additionalData: asBufferSource(aad),
          tagLength: 128,
        },
        key,
        sealed.slice(IV_LENGTH),
      ),
    );
  } catch {
    throw new CryptoError("decrypt_failed", "AES-GCM decryption failed");
  }
}

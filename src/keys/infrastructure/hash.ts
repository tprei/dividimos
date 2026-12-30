import { asBufferSource } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const HKDF_MAX_LENGTH = 8160;

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", asBufferSource(data)));
}

export async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  // WebCrypto rejects zero-length HMAC keys; RFC 2104 pads an empty key with
  // zeros to the 64-byte block, which is what HKDF/HPKE empty salts mean.
  const keyBytes = key.length === 0 ? new Uint8Array(64) : key;
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    asBufferSource(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await globalThis.crypto.subtle.sign("HMAC", cryptoKey, asBufferSource(data)),
  );
}

export async function hkdfSha256(input: {
  ikm: Uint8Array;
  salt: Uint8Array;
  info: Uint8Array;
  length: number;
}): Promise<Uint8Array> {
  if (!Number.isSafeInteger(input.length) || input.length < 1 || input.length > HKDF_MAX_LENGTH) {
    throw new CryptoError("malformed", "hkdf output length must be between 1 and 8160 bytes");
  }
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    asBufferSource(input.ikm),
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: asBufferSource(input.salt),
      info: asBufferSource(input.info),
    },
    key,
    input.length * 8,
  );
  return new Uint8Array(bits);
}

/** Stretches a secret short enough to guess, so that trying every one of them costs something. */
export async function pbkdf2Sha256(input: {
  secret: Uint8Array;
  salt: Uint8Array;
  iterations: number;
  length: number;
}): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey("raw", asBufferSource(input.secret), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: asBufferSource(input.salt), iterations: input.iterations },
    key,
    input.length * 8,
  );
  return new Uint8Array(bits);
}

import { asBufferSource, concatBytes, fromPgBytea } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

export type KeyPairBytes = { privatePkcs8: Uint8Array; publicRaw: Uint8Array };

const ED25519_PKCS8_PREFIX = fromPgBytea("\\x302e020100300506032b657004220420");
const PUBLIC_KEY_LENGTH = 32;
const SIGNATURE_LENGTH = 64;

// libsodium ge25519_has_small_order blocklist: the first 31 bytes compare
// exactly and the sign bit of the last byte is ignored.
const SMALL_ORDER_ENCODINGS: readonly Uint8Array[] = [
  fromPgBytea("\\x" + "00".repeat(32)),
  fromPgBytea("\\x01" + "00".repeat(31)),
  fromPgBytea("\\x26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05"),
  fromPgBytea("\\xc7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a"),
  fromPgBytea("\\xec" + "ff".repeat(30) + "7f"),
  fromPgBytea("\\xed" + "ff".repeat(30) + "7f"),
  fromPgBytea("\\xee" + "ff".repeat(30) + "7f"),
];

function isSmallOrderEncoding(encoding: Uint8Array): boolean {
  return SMALL_ORDER_ENCODINGS.some((blocked) => {
    let diff = 0;
    for (let i = 0; i < blocked.length - 1; i += 1) {
      diff |= (encoding[i] ?? 0) ^ (blocked[i] ?? 0);
    }
    diff |= ((encoding[blocked.length - 1] ?? 0) & 0x7f) ^ ((blocked[blocked.length - 1] ?? 0) & 0x7f);
    return diff === 0;
  });
}

export async function generateIdentityKeyPair(): Promise<KeyPairBytes> {
  const pair = await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ]);
  if (!("privateKey" in pair)) {
    throw new CryptoError("unsupported", "Ed25519 generateKey did not return a key pair");
  }
  const [privatePkcs8, publicRaw] = await Promise.all([
    globalThis.crypto.subtle.exportKey("pkcs8", pair.privateKey),
    globalThis.crypto.subtle.exportKey("raw", pair.publicKey),
  ]);
  return { privatePkcs8: new Uint8Array(privatePkcs8), publicRaw: new Uint8Array(publicRaw) };
}

export async function importSigningKey(privatePkcs8: Uint8Array): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "pkcs8",
    asBufferSource(privatePkcs8),
    { name: "Ed25519" },
    false,
    ["sign"],
  );
}

export async function sign(key: CryptoKey, message: Uint8Array): Promise<Uint8Array> {
  const signature = new Uint8Array(
    await globalThis.crypto.subtle.sign({ name: "Ed25519" }, key, asBufferSource(message)),
  );
  if (signature.length !== SIGNATURE_LENGTH) {
    throw new CryptoError("malformed", "Ed25519 signature must be 64 bytes");
  }
  return signature;
}

export async function verifySignature(
  publicRaw: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  if (publicRaw.length !== PUBLIC_KEY_LENGTH || signature.length !== SIGNATURE_LENGTH) {
    return false;
  }
  if (isSmallOrderEncoding(publicRaw) || isSmallOrderEncoding(signature.slice(0, PUBLIC_KEY_LENGTH))) {
    return false;
  }
  try {
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      asBufferSource(publicRaw),
      { name: "Ed25519" },
      true,
      ["verify"],
    );
    return await globalThis.crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      asBufferSource(signature),
      asBufferSource(message),
    );
  } catch {
    return false;
  }
}

export function ed25519Pkcs8FromScalar(raw: Uint8Array): Uint8Array {
  if (raw.length !== PUBLIC_KEY_LENGTH) {
    throw new CryptoError("malformed", "Ed25519 scalar must be 32 bytes");
  }
  return concatBytes(ED25519_PKCS8_PREFIX, raw);
}

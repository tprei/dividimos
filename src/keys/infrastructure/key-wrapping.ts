import { asBufferSource, concatBytes, fromPgBytea, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { hmacSha256 } from "./hash";
import type { KeyPairBytes } from "./signing";

const KEM_ID = 0x0020;
const KDF_ID = 0x0001;
const AEAD_ID = 0x0001;
const MODE_BASE = 0x00;

const HPKE_VERSION = utf8("HPKE-v1");
const KEM_SUITE_ID = concatBytes(utf8("KEM"), u16be(KEM_ID));
const SUITE_ID = concatBytes(utf8("HPKE"), u16be(KEM_ID), u16be(KDF_ID), u16be(AEAD_ID));

const NK = 16;
const NN = 12;
const NSECRET = 32;
const DH_LENGTH = 32;
const PUBLIC_KEY_LENGTH = 32;
const TAG_LENGTH = 16;
const HASH_LENGTH = 32;

const X25519_PKCS8_PREFIX = fromPgBytea("\\x302e020100300506032b656e04220420");

export type HpkeSealInput = {
  recipientPublicRaw: Uint8Array;
  info: Uint8Array;
  aad: Uint8Array;
  plaintext: Uint8Array;
};

export type HpkeOpenInput = {
  recipientKey: CryptoKey;
  recipientPublicRaw: Uint8Array;
  info: Uint8Array;
  aad: Uint8Array;
  sealed: Uint8Array;
};

function u16be(value: number): Uint8Array {
  return new Uint8Array([(value >>> 8) & 0xff, value & 0xff]);
}

async function labeledExtract(
  suiteId: Uint8Array,
  salt: Uint8Array,
  label: string,
  ikm: Uint8Array,
): Promise<Uint8Array> {
  return hmacSha256(salt, concatBytes(HPKE_VERSION, suiteId, utf8(label), ikm));
}

async function labeledExpand(
  suiteId: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const labeledInfo = concatBytes(u16be(length), HPKE_VERSION, suiteId, utf8(label), info);
  const blocks: Uint8Array[] = [];
  let previous: Uint8Array = new Uint8Array(0);
  const count = Math.ceil(length / HASH_LENGTH);
  for (let i = 1; i <= count; i += 1) {
    previous = await hmacSha256(prk, concatBytes(previous, labeledInfo, Uint8Array.of(i)));
    blocks.push(previous);
  }
  return concatBytes(...blocks).slice(0, length);
}

async function extractAndExpand(dh: Uint8Array, kemContext: Uint8Array): Promise<Uint8Array> {
  const eaePrk = await labeledExtract(KEM_SUITE_ID, new Uint8Array(0), "eae_prk", dh);
  return labeledExpand(KEM_SUITE_ID, eaePrk, "shared_secret", kemContext, NSECRET);
}

async function keySchedule(
  sharedSecret: Uint8Array,
  info: Uint8Array,
): Promise<{ key: Uint8Array; baseNonce: Uint8Array }> {
  const empty = new Uint8Array(0);
  const pskIdHash = await labeledExtract(SUITE_ID, empty, "psk_id_hash", empty);
  const infoHash = await labeledExtract(SUITE_ID, empty, "info_hash", info);
  const keyScheduleContext = concatBytes(Uint8Array.of(MODE_BASE), pskIdHash, infoHash);
  const secret = await labeledExtract(SUITE_ID, sharedSecret, "secret", empty);
  const [key, baseNonce] = await Promise.all([
    labeledExpand(SUITE_ID, secret, "key", keyScheduleContext, NK),
    labeledExpand(SUITE_ID, secret, "base_nonce", keyScheduleContext, NN),
  ]);
  return { key, baseNonce };
}

async function diffieHellman(
  privateKey: CryptoKey,
  publicRaw: Uint8Array,
): Promise<Uint8Array> {
  const publicKey = await globalThis.crypto.subtle.importKey(
    "raw",
    asBufferSource(publicRaw),
    { name: "X25519" },
    true,
    [],
  );
  return new Uint8Array(
    await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: publicKey },
      privateKey,
      DH_LENGTH * 8,
    ),
  );
}

async function dhWithEphemeral(input: HpkeSealInput, ephemeral: KeyPairBytes): Promise<Uint8Array> {
  if (input.recipientPublicRaw.length !== PUBLIC_KEY_LENGTH) {
    throw new CryptoError("malformed", "recipient X25519 public key must be 32 bytes");
  }
  let ephemeralPrivate: CryptoKey;
  let dh: Uint8Array;
  try {
    ephemeralPrivate = await globalThis.crypto.subtle.importKey(
      "pkcs8",
      asBufferSource(ephemeral.privatePkcs8),
      { name: "X25519" },
      false,
      ["deriveBits"],
    );
    dh = await diffieHellman(ephemeralPrivate, input.recipientPublicRaw);
  } catch {
    throw new CryptoError("malformed", "recipient X25519 public key is not a valid DH input");
  }
  const kemContext = concatBytes(ephemeral.publicRaw, input.recipientPublicRaw);
  const sharedSecret = await extractAndExpand(dh, kemContext);
  const { key, baseNonce } = await keySchedule(sharedSecret, input.info);
  const aeadKey = await globalThis.crypto.subtle.importKey(
    "raw",
    asBufferSource(key),
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: asBufferSource(baseNonce),
        additionalData: asBufferSource(input.aad),
        tagLength: 128,
      },
      aeadKey,
      asBufferSource(input.plaintext),
    ),
  );
  return concatBytes(ephemeral.publicRaw, ciphertext);
}

export async function generateEncryptionKeyPair(): Promise<KeyPairBytes> {
  const pair = await globalThis.crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  if (!("privateKey" in pair)) {
    throw new CryptoError("unsupported", "X25519 generateKey did not return a key pair");
  }
  const [privatePkcs8, publicRaw] = await Promise.all([
    globalThis.crypto.subtle.exportKey("pkcs8", pair.privateKey),
    globalThis.crypto.subtle.exportKey("raw", pair.publicKey),
  ]);
  return { privatePkcs8: new Uint8Array(privatePkcs8), publicRaw: new Uint8Array(publicRaw) };
}

export async function importDecryptionKey(privatePkcs8: Uint8Array): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "pkcs8",
    asBufferSource(privatePkcs8),
    { name: "X25519" },
    false,
    ["deriveBits"],
  );
}

export async function hpkeSeal(input: HpkeSealInput): Promise<Uint8Array> {
  return dhWithEphemeral(input, await generateEncryptionKeyPair());
}

export async function hpkeOpen(input: HpkeOpenInput): Promise<Uint8Array> {
  if (input.sealed.length < PUBLIC_KEY_LENGTH + TAG_LENGTH) {
    throw new CryptoError("malformed", "sealed payload too short");
  }
  if (input.recipientPublicRaw.length !== PUBLIC_KEY_LENGTH) {
    throw new CryptoError("malformed", "recipient X25519 public key must be 32 bytes");
  }
  const enc = input.sealed.slice(0, PUBLIC_KEY_LENGTH);
  const ciphertext = input.sealed.slice(PUBLIC_KEY_LENGTH);
  let dh: Uint8Array;
  try {
    dh = await diffieHellman(input.recipientKey, enc);
  } catch {
    throw new CryptoError("decrypt_failed", "HPKE decapsulation failed");
  }
  const sharedSecret = await extractAndExpand(dh, concatBytes(enc, input.recipientPublicRaw));
  const { key, baseNonce } = await keySchedule(sharedSecret, input.info);
  const aeadKey = await globalThis.crypto.subtle.importKey(
    "raw",
    asBufferSource(key),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  try {
    return new Uint8Array(
      await globalThis.crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: asBufferSource(baseNonce),
          additionalData: asBufferSource(input.aad),
          tagLength: 128,
        },
        aeadKey,
        ciphertext,
      ),
    );
  } catch {
    throw new CryptoError("decrypt_failed", "HPKE decryption failed");
  }
}

export function x25519Pkcs8FromScalar(raw: Uint8Array): Uint8Array {
  if (raw.length !== PUBLIC_KEY_LENGTH) {
    throw new CryptoError("malformed", "X25519 scalar must be 32 bytes");
  }
  return concatBytes(X25519_PKCS8_PREFIX, raw);
}

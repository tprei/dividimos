import { describe, expect, it } from "vitest";

import { asBufferSource, fromPgBytea, toHex } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  generateEncryptionKeyPair,
  hpkeOpen,
  hpkeSeal,
  importDecryptionKey,
  x25519Pkcs8FromScalar,
} from "./key-wrapping";

const RFC_9180_A_1_1 = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  skEm: "52c4a758a802cd8b936eceea314432798d5baf2d7e9235dc084ab1b9cfa2f736",
  pkEm: "37fda3567bdbd628e88668c3c8d7e97d1d1253b6d4ea6d44c150f741f1bf4431",
  skRm: "4612c550263fc8ad58375df3f557aac531d26850903e55a9f23f21d8534e8ac8",
  pkRm: "3948cfe0ad1ddb695d780e59077195da6c56506b027329794ab02bca80815c4d",
  plaintext: "4265617574792069732074727574682c20747275746820626561757479",
  aad: "436f756e742d30",
  ciphertext:
    "f938558b5d72f1a23810b4be2ab4f84331acc02fc97babc53a52ae8218a355a9" +
    "6d8770ac83d07bea87e13c512a",
};

function hexBytes(hex: string): Uint8Array {
  return fromPgBytea(`\\x${hex}`);
}

async function expectCode(promise: Promise<unknown>, code: CryptoError["code"]): Promise<void> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    expect(error.code).toBe(code);
    return;
  }
  expect.unreachable("expected CryptoError");
}

async function publicRawFromScalar(scalar: Uint8Array): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey(
    "pkcs8",
    asBufferSource(x25519Pkcs8FromScalar(scalar)),
    { name: "X25519" },
    true,
    ["deriveBits"],
  );
  const basePoint = new Uint8Array(32);
  basePoint[0] = 9;
  const basePointKey = await globalThis.crypto.subtle.importKey(
    "raw",
    basePoint,
    { name: "X25519" },
    true,
    [],
  );
  return new Uint8Array(
    await globalThis.crypto.subtle.deriveBits({ name: "X25519", public: basePointKey }, key, 256),
  );
}

describe("RFC 9180 A.1.1 base mode vector", () => {
  it("opens the RFC enc||ct with the RFC skRm to the RFC plaintext", async () => {
    const recipientKey = await importDecryptionKey(
      x25519Pkcs8FromScalar(hexBytes(RFC_9180_A_1_1.skRm)),
    );
    const plaintext = await hpkeOpen({
      recipientKey,
      recipientPublicRaw: hexBytes(RFC_9180_A_1_1.pkRm),
      info: hexBytes(RFC_9180_A_1_1.info),
      aad: hexBytes(RFC_9180_A_1_1.aad),
      sealed: hexBytes(RFC_9180_A_1_1.pkEm + RFC_9180_A_1_1.ciphertext),
    });
    expect(toHex(plaintext)).toBe(RFC_9180_A_1_1.plaintext);
  });

  it("matches pkEm and pkRm as the X25519 public keys of skEm and skRm", async () => {
    expect(toHex(await publicRawFromScalar(hexBytes(RFC_9180_A_1_1.skEm)))).toBe(
      RFC_9180_A_1_1.pkEm,
    );
    expect(toHex(await publicRawFromScalar(hexBytes(RFC_9180_A_1_1.skRm)))).toBe(
      RFC_9180_A_1_1.pkRm,
    );
  });

  it("fails with decrypt_failed on wrong info, wrong aad, or tampered ciphertext", async () => {
    const recipientKey = await importDecryptionKey(x25519Pkcs8FromScalar(hexBytes(RFC_9180_A_1_1.skRm)));
    const base = {
      recipientKey,
      recipientPublicRaw: hexBytes(RFC_9180_A_1_1.pkRm),
      info: hexBytes(RFC_9180_A_1_1.info),
      aad: hexBytes(RFC_9180_A_1_1.aad),
      sealed: hexBytes(RFC_9180_A_1_1.pkEm + RFC_9180_A_1_1.ciphertext),
    };
    await expectCode(hpkeOpen({ ...base, info: new TextEncoder().encode("other info") }), "decrypt_failed");
    await expectCode(hpkeOpen({ ...base, aad: hexBytes("436f756e742d31") }), "decrypt_failed");
    const tampered = base.sealed.slice();
    tampered[40] = (tampered[40] ?? 0) ^ 0x01;
    await expectCode(hpkeOpen({ ...base, sealed: tampered }), "decrypt_failed");
  });

  it("fails with decrypt_failed for the wrong recipient key", async () => {
    const stranger = await generateEncryptionKeyPair();
    const strangerKey = await importDecryptionKey(stranger.privatePkcs8);
    await expectCode(
      hpkeOpen({
        recipientKey: strangerKey,
        recipientPublicRaw: stranger.publicRaw,
        info: hexBytes(RFC_9180_A_1_1.info),
        aad: hexBytes(RFC_9180_A_1_1.aad),
        sealed: hexBytes(RFC_9180_A_1_1.pkEm + RFC_9180_A_1_1.ciphertext),
      }),
      "decrypt_failed",
    );
  });
});

describe("hpkeSeal and hpkeOpen roundtrip", () => {
  it("seals with a fresh ephemeral key each time and opens", async () => {
    const recipient = await generateEncryptionKeyPair();
    const recipientKey = await importDecryptionKey(recipient.privatePkcs8);
    const input = {
      recipientPublicRaw: recipient.publicRaw,
      info: new TextEncoder().encode("dividimos/keyring-wrap/v1"),
      aad: new Uint8Array([1, 2, 3]),
      plaintext: new TextEncoder().encode("chave do cofre"),
    };
    const first = await hpkeSeal(input);
    const second = await hpkeSeal(input);
    expect(first).toHaveLength(input.plaintext.length + 32 + 16);
    expect(toHex(first)).not.toBe(toHex(second));
    expect(await hpkeOpen({ ...input, recipientKey, sealed: first })).toEqual(input.plaintext);
    expect(await hpkeOpen({ ...input, recipientKey, sealed: second })).toEqual(input.plaintext);
  });

  it("rejects short sealed input as malformed", async () => {
    const recipient = await generateEncryptionKeyPair();
    const recipientKey = await importDecryptionKey(recipient.privatePkcs8);
    await expectCode(
      hpkeOpen({
        recipientKey,
        recipientPublicRaw: recipient.publicRaw,
        info: new Uint8Array(0),
        aad: new Uint8Array(0),
        sealed: new Uint8Array(40),
      }),
      "malformed",
    );
  });

  it("rejects recipient public keys that are not 32 bytes", async () => {
    await expectCode(
      hpkeSeal({
        recipientPublicRaw: new Uint8Array(31),
        info: new Uint8Array(0),
        aad: new Uint8Array(0),
        plaintext: new Uint8Array(1),
      }),
      "malformed",
    );
  });

  it("rejects the all-zero recipient key as malformed", async () => {
    await expectCode(
      hpkeSeal({
        recipientPublicRaw: new Uint8Array(32),
        info: new Uint8Array(0),
        aad: new Uint8Array(0),
        plaintext: new Uint8Array(1),
      }),
      "malformed",
    );
  });
});

describe("x25519Pkcs8FromScalar", () => {
  it("rejects scalars that are not 32 bytes", () => {
    expect(() => x25519Pkcs8FromScalar(new Uint8Array(16))).toThrow();
  });
});

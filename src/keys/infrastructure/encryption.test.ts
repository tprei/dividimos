import { describe, expect, it } from "vitest";

import { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "./encryption";
import { fromPgBytea, toHex } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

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

describe("generateSymmetricKeyBytes", () => {
  it("returns 32 fresh bytes", () => {
    const first = generateSymmetricKeyBytes();
    const second = generateSymmetricKeyBytes();
    expect(first).toHaveLength(32);
    expect(toHex(first)).not.toBe(toHex(second));
  });
});

describe("importAeadKey", () => {
  it("imports a non-extractable AES-GCM key", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    expect(key.extractable).toBe(false);
    expect(key.usages).toEqual(["encrypt", "decrypt"]);
    await expect(globalThis.crypto.subtle.exportKey("raw", key)).rejects.toThrow();
  });

  it("rejects keys that are not 32 bytes", async () => {
    await expectCode(importAeadKey(new Uint8Array(16)), "malformed");
  });
});

describe("aeadSeal and aeadOpen", () => {
  it("roundtrips with a random 12-byte IV and 16-byte tag", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const plaintext = new TextEncoder().encode("lanche de sexta");
    const aad = fromPgBytea("\\x010203");
    const sealed = await aeadSeal(key, plaintext, aad);
    expect(sealed).toHaveLength(plaintext.length + 12 + 16);
    expect(await aeadOpen(key, sealed, aad)).toEqual(plaintext);
    expect(toHex(await aeadSeal(key, plaintext, aad))).not.toBe(toHex(sealed));
  });

  it("roundtrips empty plaintext and empty aad", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const sealed = await aeadSeal(key, new Uint8Array(0), new Uint8Array(0));
    expect(sealed).toHaveLength(28);
    expect(await aeadOpen(key, sealed, new Uint8Array(0))).toEqual(new Uint8Array(0));
  });

  it("fails with decrypt_failed on wrong aad", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const sealed = await aeadSeal(key, new Uint8Array([1, 2, 3]), new Uint8Array([9]));
    await expectCode(aeadOpen(key, sealed, new Uint8Array([8])), "decrypt_failed");
  });

  it("fails with decrypt_failed on a flipped ciphertext bit", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const sealed = await aeadSeal(key, new Uint8Array([1, 2, 3, 4]), new Uint8Array([9]));
    const tampered = sealed.slice();
    tampered[15] = (tampered[15] ?? 0) ^ 0x01;
    await expectCode(aeadOpen(key, tampered, new Uint8Array([9])), "decrypt_failed");
  });

  it("fails with decrypt_failed on a flipped auth tag bit", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const sealed = await aeadSeal(key, new Uint8Array([1, 2, 3, 4]), new Uint8Array([9]));
    const tampered = sealed.slice();
    tampered[sealed.length - 1] = (tampered[sealed.length - 1] ?? 0) ^ 0x01;
    await expectCode(aeadOpen(key, tampered, new Uint8Array([9])), "decrypt_failed");
  });

  it("fails with decrypt_failed on truncated input", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const sealed = await aeadSeal(key, new Uint8Array([1, 2, 3]), new Uint8Array([9]));
    await expectCode(aeadOpen(key, sealed.slice(0, 20), new Uint8Array([9])), "decrypt_failed");
    await expectCode(aeadOpen(key, new Uint8Array(0), new Uint8Array([9])), "decrypt_failed");
  });

  it("fails with decrypt_failed on the wrong key", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const other = await importAeadKey(generateSymmetricKeyBytes());
    const sealed = await aeadSeal(key, new Uint8Array([1, 2, 3]), new Uint8Array([9]));
    await expectCode(aeadOpen(other, sealed, new Uint8Array([9])), "decrypt_failed");
  });
});

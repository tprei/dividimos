import { describe, expect, it } from "vitest";

import { fromPgBytea, toHex } from "@/shared/kernel/bytes";
import {
  ed25519Pkcs8FromScalar,
  generateIdentityKeyPair,
  importSigningKey,
  sign,
  verifySignature,
  type KeyPairBytes,
} from "./signing";

const RFC_8032_VECTORS = [
  {
    secretKey: "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    publicKey: "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
    message: "",
    signature:
      "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
      "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  },
  {
    secretKey: "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
    publicKey: "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
    message: "72",
    signature:
      "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da" +
      "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
  },
  {
    secretKey: "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
    publicKey: "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
    message: "af82",
    signature:
      "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac" +
      "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
  },
];

function hexBytes(hex: string): Uint8Array {
  return fromPgBytea(`\\x${hex}`);
}

function flipFirstBit(bytes: Uint8Array): Uint8Array {
  const copy = bytes.slice();
  copy[0] = (copy[0] ?? 0) ^ 0x01;
  return copy;
}

describe("RFC 8032 section 7.1 Ed25519 vectors", () => {
  for (const [index, vector] of RFC_8032_VECTORS.entries()) {
    it(`TEST ${index + 1} signs and verifies`, async () => {
      const key = await importSigningKey(ed25519Pkcs8FromScalar(hexBytes(vector.secretKey)));
      const message = hexBytes(vector.message);
      const signature = await sign(key, message);
      expect(toHex(signature)).toBe(vector.signature);
      expect(await verifySignature(hexBytes(vector.publicKey), message, signature)).toBe(true);
    });

    it(`TEST ${index + 1} rejects a flipped message bit and a flipped signature bit`, async () => {
      const key = await importSigningKey(ed25519Pkcs8FromScalar(hexBytes(vector.secretKey)));
      const message = hexBytes(vector.message);
      const signature = await sign(key, message);
      if (message.length > 0) {
        expect(await verifySignature(hexBytes(vector.publicKey), flipFirstBit(message), signature)).toBe(false);
      }
      expect(await verifySignature(hexBytes(vector.publicKey), message, flipFirstBit(signature))).toBe(false);
    });
  }
});

describe("generateIdentityKeyPair", () => {
  it("returns 32-byte public key and matching pkcs8 private key", async () => {
    const pair: KeyPairBytes = await generateIdentityKeyPair();
    expect(pair.publicRaw).toHaveLength(32);
    expect(pair.privatePkcs8[0]).toBe(0x30);
    const key = await importSigningKey(pair.privatePkcs8);
    const message = new TextEncoder().encode("dividimos");
    expect(await verifySignature(pair.publicRaw, message, await sign(key, message))).toBe(true);
    expect(await verifySignature(pair.publicRaw, message, new Uint8Array(64))).toBe(false);
  });

  it("imports private keys as non-extractable", async () => {
    const pair = await generateIdentityKeyPair();
    const key = await importSigningKey(pair.privatePkcs8);
    expect(key.extractable).toBe(false);
    await expect(globalThis.crypto.subtle.exportKey("pkcs8", key)).rejects.toThrow();
  });
});

describe("verifySignature", () => {
  it("returns false for the wrong public key", async () => {
    const signer = await generateIdentityKeyPair();
    const stranger = await generateIdentityKeyPair();
    const message = new TextEncoder().encode("dividimos");
    const key = await importSigningKey(signer.privatePkcs8);
    const signature = await sign(key, message);
    expect(await verifySignature(stranger.publicRaw, message, signature)).toBe(false);
  });

  it("returns false for malformed lengths", async () => {
    const pair = await generateIdentityKeyPair();
    expect(await verifySignature(pair.publicRaw.slice(0, 31), new Uint8Array(0), new Uint8Array(64))).toBe(false);
    expect(await verifySignature(pair.publicRaw, new Uint8Array(0), new Uint8Array(63))).toBe(false);
  });

  it("returns false for small-order public keys and signature points on any message", async () => {
    const zeroKey = new Uint8Array(32);
    const oneKey = new Uint8Array(32);
    oneKey[0] = 1;
    const trivialSignature = new Uint8Array(64);
    trivialSignature[0] = 1;
    const message = new TextEncoder().encode("qualquer mensagem");
    expect(await verifySignature(zeroKey, message, trivialSignature)).toBe(false);
    expect(await verifySignature(oneKey, message, trivialSignature)).toBe(false);
    expect(await verifySignature(oneKey, message, new Uint8Array(64))).toBe(false);
    expect(await verifySignature(zeroKey, message, new Uint8Array(64))).toBe(false);
  });

  it("ignores the sign bit when matching the blocklist", async () => {
    const pMinusOne = new Uint8Array(32);
    pMinusOne[0] = 0xec;
    pMinusOne.fill(0xff, 1);
    const validKey = await generateIdentityKeyPair();
    expect(await verifySignature(pMinusOne, new Uint8Array(0), new Uint8Array(64))).toBe(false);
    expect(await verifySignature(validKey.publicRaw, new Uint8Array(0), new Uint8Array(64))).toBe(false);
  });
});

describe("ed25519Pkcs8FromScalar", () => {
  it("rejects scalars that are not 32 bytes", () => {
    expect(() => ed25519Pkcs8FromScalar(new Uint8Array(31))).toThrow();
  });
});

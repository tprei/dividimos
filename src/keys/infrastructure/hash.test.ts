import { describe, expect, it } from "vitest";

import { toHex, fromPgBytea } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { hmacSha256, hkdfSha256, pbkdf2Sha256, randomBytes, sha256 } from "./hash";

async function expectMalformedCode(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    expect(error.code).toBe("malformed");
    return;
  }
  expect.unreachable("expected CryptoError malformed");
}

describe("sha256", () => {
  it("matches FIPS 180 vectors", async () => {
    expect(toHex(await sha256(new TextEncoder().encode("")))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(toHex(await sha256(new TextEncoder().encode("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("hmacSha256", () => {
  it("matches RFC 4231 test case 2", async () => {
    const key = new TextEncoder().encode("Jefe");
    const data = new TextEncoder().encode("what do ya want for nothing?");
    expect(toHex(await hmacSha256(key, data))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("accepts an empty key", async () => {
    const mac = await hmacSha256(new Uint8Array(0), new TextEncoder().encode("Hi There"));
    expect(mac).toHaveLength(32);
  });
});

describe("hkdfSha256", () => {
  it("matches RFC 5869 test case 1", async () => {
    const ikm = new Uint8Array(22).fill(0x0b);
    const salt = fromPgBytea("\\x000102030405060708090a0b0c");
    const info = fromPgBytea("\\xf0f1f2f3f4f5f6f7f8f9");
    const okm = await hkdfSha256({ ikm, salt, info, length: 42 });
    expect(toHex(okm)).toBe(
      "3cb25f25faacd57a90434f64d0362f2a" +
        "2d2d0a90cf1a5a4c5db02d56ecc4c5bf" +
        "34007208d5b887185865",
    );
  });

  it("matches RFC 5869 test case 3 with zero-length salt and info", async () => {
    const ikm = new Uint8Array(22).fill(0x0b);
    const okm = await hkdfSha256({ ikm, salt: new Uint8Array(0), info: new Uint8Array(0), length: 42 });
    expect(toHex(okm)).toBe(
      "8da4e775a563c18f715f802a063c5a31" +
        "b8a11f5c5ee1879ec3454e5f3c738d2d" +
        "9d201395faa4b61a96c8",
    );
  });

  it("rejects non-positive lengths", async () => {
    await expect(
      hkdfSha256({ ikm: new Uint8Array(1), salt: new Uint8Array(0), info: new Uint8Array(0), length: 0 }),
    ).rejects.toThrow();
  });

  it("accepts the sha-256 maximum output of 8160 bytes", async () => {
    const okm = await hkdfSha256({
      ikm: new Uint8Array(1),
      salt: new Uint8Array(0),
      info: new Uint8Array(0),
      length: 8160,
    });
    expect(okm).toHaveLength(8160);
  });

  it("rejects lengths above 8160 bytes with CryptoError malformed", async () => {
    for (const length of [8161, 536_870_912]) {
      await expectMalformedCode(
        hkdfSha256({ ikm: new Uint8Array(1), salt: new Uint8Array(0), info: new Uint8Array(0), length }),
      );
    }
  });
});

describe("randomBytes", () => {
  it("returns the requested length and fresh bytes", () => {
    expect(randomBytes(32)).toHaveLength(32);
    expect(randomBytes(0)).toHaveLength(0);
    expect(toHex(randomBytes(32))).not.toBe(toHex(randomBytes(32)));
  });
});

describe("pbkdf2Sha256", () => {
  it.each([
    [1, "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b"],
    [4096, "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a"],
  ])("matches the published vector for %i iterations", async (iterations, expected) => {
    const bytes = await pbkdf2Sha256({
      secret: new TextEncoder().encode("password"),
      salt: new TextEncoder().encode("salt"),
      iterations,
      length: 32,
    });
    expect(toHex(bytes)).toBe(expected);
  });
});

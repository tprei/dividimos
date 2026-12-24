import { describe, expect, it } from "vitest";
import { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { E2eeError, type E2eeErrorCode } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { openVendorCharge, sealVendorCharge, type VendorChargeV1 } from "./charge-format";

const USER_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const CHARGE_ID = "5c4b3a29-1807-4f6e-8d5c-4b3a29180700";
const OTHER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

async function fixture(userId: string = USER_ID, generation = 3): Promise<UnlockedAccount> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  return {
    userId,
    generation,
    identityPublicRaw: new Uint8Array(32),
    encryptionPublicRaw: new Uint8Array(32),
    signingKey: key,
    decryptionKey: key,
    selfDataKey: key,
    vendorDataKey: key,
    receiptDigestKey: new Uint8Array(32),
  };
}

function seal(account: UnlockedAccount, value: VendorChargeV1, id: string = CHARGE_ID): Promise<Uint8Array> {
  return sealVendorCharge({ account, id, value });
}

function open(
  account: UnlockedAccount,
  ct: Uint8Array,
  id: string = CHARGE_ID,
  generation = account.generation,
): Promise<VendorChargeV1> {
  return openVendorCharge({ account, id, generation, ct });
}

async function expectCode(run: Promise<unknown>, code: E2eeErrorCode): Promise<void> {
  await expect(run).rejects.toBeInstanceOf(E2eeError);
  await expect(run).rejects.toMatchObject({ code });
}

describe("sealVendorCharge", () => {
  it("round-trips an amount with and without a description", async () => {
    const account = await fixture();
    expect(await open(account, await seal(account, { v: 1, amountCents: 250, description: "Café" }))).toEqual({
      v: 1,
      amountCents: 250,
      description: "Café",
    });
    expect(await open(account, await seal(account, { v: 1, amountCents: 1, description: null }))).toEqual({
      v: 1,
      amountCents: 1,
      description: null,
    });
  });

  it("seals exactly the canonical v1 JSON over the scope AAD", async () => {
    const account = await fixture(USER_ID, 7);
    const sealed = await seal(account, { v: 1, amountCents: 250, description: "Café" });
    const plaintext = await aeadOpen(
      account.vendorDataKey,
      sealed,
      encodeFields("vendor-charge", [USER_ID, CHARGE_ID, 7]),
    );
    expect(fromUtf8(plaintext)).toBe('{"v":1,"amountCents":250,"description":"Café"}');
  });

  it.each([
    ["zero", 0],
    ["fractional", 0.5],
    ["above the cap", 100_000_000],
    ["negative", -5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
  ] as const)("rejects %s amounts", async (_label, amountCents) => {
    await expectCode(seal(await fixture(), { v: 1, amountCents, description: null }), "malformed");
  });

  it("accepts one cent and the 99,999,999-cent cap", async () => {
    const account = await fixture();
    await expect(seal(account, { v: 1, amountCents: 1, description: null })).resolves.toBeInstanceOf(Uint8Array);
    await expect(seal(account, { v: 1, amountCents: 99_999_999, description: null })).resolves.toBeInstanceOf(
      Uint8Array,
    );
  });

  it.each([
    ["160 scalars", "a".repeat(160)],
    ["160 four-byte scalars", "🍕".repeat(160)],
  ] as const)("accepts a %s description", async (_label, description) => {
    await expect(seal(await fixture(), { v: 1, amountCents: 1, description })).resolves.toBeInstanceOf(Uint8Array);
  });

  it("refuses a description whose capsule would exceed 1024 bytes", async () => {
    await expectCode(
      seal(await fixture(), { v: 1, amountCents: 1, description: "\u0001".repeat(160) }),
      "malformed",
    );
  });

  it.each([
    ["161 scalars", "a".repeat(161)],
    ["leading whitespace", " café"],
    ["trailing whitespace", "café "],
    ["whitespace only", "   "],
    ["empty", ""],
    ["NUL", "café\0"],
    ["a lone surrogate", "café\ud83d"],
  ] as const)("rejects a description with %s", async (_label, description) => {
    await expectCode(seal(await fixture(), { v: 1, amountCents: 1, description }), "malformed");
  });

  it.each([
    ["an upper-case charge id", CHARGE_ID.toUpperCase(), 3],
    ["a generation of zero", CHARGE_ID, 0],
    ["a generation past int4", CHARGE_ID, 2147483648],
  ] as const)("refuses to seal for %s", async (_label, id, generation) => {
    await expectCode(
      seal(await fixture(USER_ID, generation), { v: 1, amountCents: 1, description: null }, id),
      "malformed",
    );
  });
});

describe("openVendorCharge", () => {
  it("refuses a capsule sealed by another account or under another scope", async () => {
    const account = await fixture();
    const ct = await seal(account, { v: 1, amountCents: 250, description: null });
    await expectCode(
      openVendorCharge({ account: { ...account, userId: OTHER_ID }, id: CHARGE_ID, generation: 3, ct }),
      "decrypt_failed",
    );
    await expectCode(open(account, ct, OTHER_ID), "decrypt_failed");
    await expectCode(open(account, ct, CHARGE_ID, 4), "decrypt_failed");
    const tampered = ct.slice();
    tampered[tampered.length - 1] ^= 0xff;
    await expectCode(open(account, tampered), "decrypt_failed");
  });

  it.each([
    ["28 bytes", 28],
    ["1025 bytes", 1025],
  ] as const)("rejects a %s capsule before decrypting", async (_label, length) => {
    await expectCode(open(await fixture(), new Uint8Array(length)), "malformed");
  });

  it.each([
    ["29 bytes", 29],
    ["1024 bytes", 1024],
  ] as const)("passes the length bounds for a %s capsule", async (_label, length) => {
    await expectCode(open(await fixture(), new Uint8Array(length)), "decrypt_failed");
  });

  it.each([
    ["non-canonical key order", '{"description":null,"v":1,"amountCents":250}', "malformed"],
    ["an extra key", '{"v":1,"amountCents":250,"description":null,"x":1}', "malformed"],
    ["an unknown version", '{"v":99,"amountCents":250,"description":null}', "unsupported"],
    ["a fractional amount", '{"v":1,"amountCents":0.5,"description":null}', "malformed"],
    ["a string amount", '{"v":1,"amountCents":"250","description":null}', "malformed"],
    ["not JSON at all", "pending", "malformed"],
    ["not an object", "[1]", "malformed"],
  ] as const)("rejects plaintexts with %s", async (_label, plaintext, code) => {
    const account = await fixture();
    const ct = await aeadSeal(
      account.vendorDataKey,
      utf8(plaintext),
      encodeFields("vendor-charge", [account.userId, CHARGE_ID, account.generation]),
    );
    await expectCode(open(account, ct), code);
  });

  it("rejects swapped keys and own extra keys", async () => {
    const account = await fixture();
    for (const plaintext of [
      '{"__proto__":null,"v":1,"amountCents":250,"description":null}',
      '{"amountCents":250,"v":1,"description":null}',
    ]) {
      const ct = await aeadSeal(
        account.vendorDataKey,
        utf8(plaintext),
        encodeFields("vendor-charge", [account.userId, CHARGE_ID, account.generation]),
      );
      await expectCode(open(account, ct), "malformed");
    }
  });

  it("accepts irregular whitespace because only key order is canonical", async () => {
    const account = await fixture();
    const ct = await aeadSeal(
      account.vendorDataKey,
      utf8(JSON.stringify({ v: 1, amountCents: 250, description: null }, null, 2)),
      encodeFields("vendor-charge", [account.userId, CHARGE_ID, account.generation]),
    );
    await expect(open(account, ct)).resolves.toEqual({ v: 1, amountCents: 250, description: null });
  });
});

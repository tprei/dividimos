import { describe, expect, it } from "vitest";

import { encodeFields, fromPgBytea, toHex } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { generateIdentityKeyPair } from "./signing";
import {
  ACCOUNT_BACKUP_INFO,
  ACCOUNT_BUNDLE_LABEL,
  DEVICE_APPROVAL_INFO,
  KEYRING_WRAP_INFO,
  PASSKEY_PRF_INFO,
  RECEIPT_DIGEST_INFO,
  SELF_DATA_INFO,
  VENDOR_DATA_INFO,
  accountBackupAad,
  accountBundleBytes,
  derivePasskeyBackupKeyBytes,
  deriveReceiptDigestKeyBytes,
  deriveSelfDataKeyBytes,
  deriveVendorDataKeyBytes,
  deviceApprovalAad,
  endorsementMessage,
  keyringWrapAad,
  parseAccountBundle,
  passkeyPrfSalt,
} from "./labels";

const USER_ID = "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e4f";
const IDENTITY_PKCS8 = fromPgBytea(
  "\\x302e020100300506032b657004220420" +
    "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
);

const VENDOR_SEED = new Uint8Array(32).fill(7);

function expectMalformed(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    expect(error.code).toBe("malformed");
    return;
  }
  expect.unreachable("expected CryptoError malformed");
}

describe("frozen label constants", () => {
  it("keeps the plan values byte-for-byte", () => {
    expect(KEYRING_WRAP_INFO).toBe("dividimos/keyring-wrap/v1");
    expect(DEVICE_APPROVAL_INFO).toBe("dividimos/device-approval/v1");
    expect(PASSKEY_PRF_INFO).toBe("dividimos/passkey-prf/v1");
    expect(ACCOUNT_BACKUP_INFO).toBe("dividimos/account-backup/v1");
    expect(SELF_DATA_INFO).toBe("dividimos/self-data/v1");
    expect(RECEIPT_DIGEST_INFO).toBe("dividimos/receipt-digest/v1");
    expect(VENDOR_DATA_INFO).toBe("dividimos/vendor-data/v1");
  });
});

describe("aad and message helpers", () => {
  it("builds the keyring wrap aad and reacts to every component", () => {
    const aad = toHex(keyringWrapAad(USER_ID, 1, USER_ID, 3));
    expect(aad).toBe(toHex(keyringWrapAad(USER_ID, 1, USER_ID, 3)));
    expect(aad).not.toBe(toHex(keyringWrapAad(USER_ID, 2, USER_ID, 3)));
    expect(aad).not.toBe(toHex(keyringWrapAad(USER_ID, 1, USER_ID, 4)));
    expect(aad).not.toBe(toHex(keyringWrapAad(USER_ID, 1, "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e5f", 3)));
  });

  it("builds endorsement messages that bind user, generation and both public keys", () => {
    const identity = fromPgBytea("\\x" + "11".repeat(32));
    const encryption = fromPgBytea("\\x" + "22".repeat(32));
    const message = toHex(endorsementMessage(USER_ID, 1, identity, encryption));
    expect(message).toBe(toHex(endorsementMessage(USER_ID, 1, identity, encryption)));
    expect(message).not.toBe(toHex(endorsementMessage(USER_ID, 2, identity, encryption)));
    expect(message).not.toBe(toHex(endorsementMessage(USER_ID, 1, encryption, identity)));
  });

  it("builds device approval and account backup aads", () => {
    expect(deviceApprovalAad(USER_ID, "req-1")).not.toEqual(deviceApprovalAad(USER_ID, "req-2"));
    expect(accountBackupAad(USER_ID, 1)).not.toEqual(accountBackupAad(USER_ID, 2));
  });
});

describe("account bundle", () => {
  it("roundtrips serialization and parsing", async () => {
    const keys = await generateIdentityKeyPair();
    const bytes = accountBundleBytes(USER_ID, 7, keys.privatePkcs8, keys.publicRaw, VENDOR_SEED);
    expect(parseAccountBundle(bytes)).toEqual({
      userId: USER_ID,
      generation: 7,
      identityPkcs8: keys.privatePkcs8,
      encryptionPkcs8: keys.publicRaw,
      vendorDataSeed: VENDOR_SEED,
    });
  });

  it("rejects truncated prefixes, a wrong label, and trailing bytes", async () => {
    const keys = await generateIdentityKeyPair();
    const bytes = accountBundleBytes(USER_ID, 1, keys.privatePkcs8, keys.publicRaw, VENDOR_SEED);
    for (let length = 0; length < bytes.length; length += 1) {
      expectMalformed(() => parseAccountBundle(bytes.slice(0, length)));
    }
    const wrongLabel = bytes.slice();
    wrongLabel[0] = (wrongLabel[0] ?? 0) ^ 0x01;
    expectMalformed(() => parseAccountBundle(wrongLabel));
    const trailing = new Uint8Array(bytes.length + 1);
    trailing.set(bytes);
    trailing[bytes.length] = 0;
    expectMalformed(() => parseAccountBundle(trailing));
  });

  it("rejects a bundle whose integer field is not 8 bytes", async () => {
    const keys = await generateIdentityKeyPair();
    const bytes = accountBundleBytes(USER_ID, 1, keys.privatePkcs8, keys.publicRaw, VENDOR_SEED);
    expect(parseAccountBundle(bytes).generation).toBe(1);
    const tampered = bytes.slice();
    const intLengthOffset = "account-bundle".length + 1 + 4 + USER_ID.length;
    tampered[intLengthOffset] = 7;
    expectMalformed(() => parseAccountBundle(tampered));
  });

  it("rejects a bundle whose string field is not valid utf-8", async () => {
    const keys = await generateIdentityKeyPair();
    const bytes = accountBundleBytes(USER_ID, 1, keys.privatePkcs8, keys.publicRaw, VENDOR_SEED);
    const tampered = bytes.slice();
    tampered["account-bundle".length + 1 + 4] = 0xff;
    expectMalformed(() => parseAccountBundle(tampered));
  });

  it("rejects a vendor data seed that is not 32 bytes, built or parsed", async () => {
    const keys = await generateIdentityKeyPair();
    for (const length of [31, 33]) {
      const seed = new Uint8Array(length).fill(7);
      expectMalformed(() => accountBundleBytes(USER_ID, 1, keys.privatePkcs8, keys.publicRaw, seed));
      const encoded = encodeFields(ACCOUNT_BUNDLE_LABEL, [USER_ID, 1, keys.privatePkcs8, keys.publicRaw, seed]);
      expectMalformed(() => parseAccountBundle(encoded));
    }
  });

  it("rejects a bundle without the vendor data seed", async () => {
    const keys = await generateIdentityKeyPair();
    const encoded = encodeFields(ACCOUNT_BUNDLE_LABEL, [USER_ID, 1, keys.privatePkcs8, keys.publicRaw]);
    expectMalformed(() => parseAccountBundle(encoded));
  });
});

describe("derived keys", () => {
  it("derives the self-data key with the frozen info and user salt", async () => {
    expect(toHex(await deriveSelfDataKeyBytes(IDENTITY_PKCS8, USER_ID))).toBe(
      "4cb1092f0c2563cb3361c12489601a770551c6cb4be3bbecf633072cf57a85d5",
    );
    expect(toHex(await deriveSelfDataKeyBytes(IDENTITY_PKCS8, "outra@pessoa"))).not.toBe(
      toHex(await deriveSelfDataKeyBytes(IDENTITY_PKCS8, USER_ID)),
    );
  });

  it("derives the receipt digest key independently of the self-data key", async () => {
    expect(toHex(await deriveReceiptDigestKeyBytes(IDENTITY_PKCS8, USER_ID))).toBe(
      "6e8b5dbb9fc04e4eac3bb1ac271f14a6dcc6fe44a6a1617bac51832f6d86d0ad",
    );
  });

  it("derives the passkey backup key from the PRF output with an empty salt", async () => {
    const prfOutput = fromPgBytea("\\x" + "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    expect(toHex(await derivePasskeyBackupKeyBytes(prfOutput))).toBe(
      "24bb7f86a863b67ead0b9f0b06b4d637ff406a0f085b3589df6db4ad69d6dee0",
    );
    expect(toHex(await derivePasskeyBackupKeyBytes(new Uint8Array(32)))).not.toBe(
      toHex(await derivePasskeyBackupKeyBytes(prfOutput)),
    );
  });

  it("derives the passkey PRF salt from the frozen info", async () => {
    expect(toHex(await passkeyPrfSalt())).toBe(
      "b528ebc937a5a4d2528ed5a3cde45115aaf242d508b28ba6852076e68cbd2385",
    );
  });

  it("derives the vendor data key deterministically from the seed", async () => {
    const seed = new Uint8Array(32).fill(7);
    const key = await deriveVendorDataKeyBytes(seed);
    expect(key.length).toBe(32);
    expect(toHex(await deriveVendorDataKeyBytes(seed.slice()))).toBe(toHex(key));
    expect(toHex(await deriveVendorDataKeyBytes(new Uint8Array(32).fill(8)))).not.toBe(toHex(key));
    await expect(deriveVendorDataKeyBytes(new Uint8Array(31).fill(7))).rejects.toMatchObject({ code: "malformed" });
  });
});

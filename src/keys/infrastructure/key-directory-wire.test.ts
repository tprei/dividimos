import { describe, expect, it } from "vitest";
import { toPgBytea } from "@/shared/kernel/bytes";
import { wireMutations } from "@/test/wire-mutations";
import { decodeDirectoryKeyRows, decodeRegisteredKeys } from "./key-directory-wire";

const ALICE = "00000000-0000-0000-0000-000000000001";
const CREATED_AT = "2026-11-02T12:00:00.000Z";
const ROW = {
  userId: ALICE,
  generation: 1,
  identityPublicKey: toPgBytea(new Uint8Array(32).fill(1)),
  encryptionPublicKey: toPgBytea(new Uint8Array(32).fill(2)),
  endorsement: null,
  createdAt: CREATED_AT,
  supersededAt: null,
};

describe("directory key and registration enforce exact keys and generation", () => {
  it("decodes directory key rows", () => {
    expect(decodeDirectoryKeyRows([ROW]).ok).toBe(true);
    expect(decodeDirectoryKeyRows([{ ...ROW, generation: 0 }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...ROW, identityPublicKey: "deadbeef" }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...ROW, extra: 1 }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...ROW, supersededAt: 3 }]).ok).toBe(false);
  });

  it("accepts one-byte keys and an endorsement", () => {
    const row = {
      ...ROW,
      identityPublicKey: toPgBytea(new Uint8Array(1)),
      encryptionPublicKey: toPgBytea(new Uint8Array(1)),
      endorsement: toPgBytea(new Uint8Array(1)),
    };
    expect(decodeDirectoryKeyRows([row]).ok).toBe(true);
  });

  it.each([
    ["empty key hex", { identityPublicKey: "\\x" }],
    ["odd-length key hex", { encryptionPublicKey: "\\x0" }],
    ["uppercase key hex", { identityPublicKey: "\\xAB" }],
    ["malformed endorsement hex", { endorsement: "\\x0" }],
    ["a generation of zero", { generation: 0 }],
    ["a fractional generation", { generation: 1.5 }],
  ])("rejects a directory row with %s", (_label, patch) => {
    expect(decodeDirectoryKeyRows([{ ...ROW, ...patch }]).ok).toBe(false);
  });

  it("accepts only the row mutations the old decoder accepted", () => {
    expect(
      wireMutations(ROW)
        .filter((m) => decodeDirectoryKeyRows([m.value]).ok)
        .map((m) => m.label),
    ).toEqual([
      "userId=x",
      "userId=bytea",
      "userId=badBytea",
      "generation=1",
      "generation=2^31",
      "generation=2^53",
      "identityPublicKey=bytea",
      "encryptionPublicKey=bytea",
      "endorsement=null",
      "endorsement=bytea",
      "createdAt=empty",
      "createdAt=x",
      "createdAt=bytea",
      "createdAt=badBytea",
      "supersededAt=null",
      "supersededAt=empty",
      "supersededAt=x",
      "supersededAt=bytea",
      "supersededAt=badBytea",
    ]);
  });

  it("accepts only the registration mutations the old decoder accepted", () => {
    const registration = { generation: 1, deviceId: ALICE };
    expect(
      wireMutations(registration)
        .filter((m) => decodeRegisteredKeys(m.value).ok)
        .map((m) => m.label),
    ).toEqual([
      "generation=1",
      "generation=2^31",
      "generation=2^53",
      "deviceId=x",
      "deviceId=bytea",
      "deviceId=badBytea",
    ]);
  });
});

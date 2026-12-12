import { describe, expect, it } from "vitest";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { decodeDirectoryKeyRows } from "./key-directory-wire";

const ALICE = "00000000-0000-0000-0000-000000000001";
const CREATED_AT = "2026-11-02T12:00:00.000Z";

describe("ledger wire decoders", () => {
  it("decodes directory key rows", () => {
    const row = {
      userId: ALICE,
      generation: 1,
      identityPublicKey: toPgBytea(new Uint8Array(32).fill(1)),
      encryptionPublicKey: toPgBytea(new Uint8Array(32).fill(2)),
      endorsement: null,
      createdAt: CREATED_AT,
      supersededAt: null,
    };
    const decoded = decodeDirectoryKeyRows([row]);
    expect(decoded.ok).toBe(true);
    expect(decodeDirectoryKeyRows([{ ...row, generation: 0 }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...row, identityPublicKey: "deadbeef" }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...row, extra: 1 }]).ok).toBe(false);
    expect(decodeDirectoryKeyRows([{ ...row, supersededAt: 3 }]).ok).toBe(false);
  });
});

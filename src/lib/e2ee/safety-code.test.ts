import { describe, expect, it } from "vitest";

import { fromPgBytea } from "./bytes";
import { deviceApprovalCode, deviceApprovalCommitment, safetyCode } from "./safety-code";

const ALICE = {
  userA: "alice",
  identityA: fromPgBytea("\\x" + "11".repeat(32)),
  encryptionA: new Uint8Array(32).fill(0x33),
  userB: "bob",
  identityB: fromPgBytea("\\x" + "22".repeat(32)),
  encryptionB: new Uint8Array(32).fill(0x44),
};

describe("safetyCode", () => {
  it("derives the known 12-digit code in groups of three", async () => {
    expect(await safetyCode(ALICE)).toBe("597 736 779 253");
  });

  it("is symmetric in argument order", async () => {
    const swapped = {
      userA: ALICE.userB,
      identityA: ALICE.identityB,
      encryptionA: ALICE.encryptionB,
      userB: ALICE.userA,
      identityB: ALICE.identityA,
      encryptionB: ALICE.encryptionA,
    };
    expect(await safetyCode(swapped)).toBe(await safetyCode(ALICE));
  });

  it("changes when either identity or user changes", async () => {
    const otherIdentity = await safetyCode({
      ...ALICE,
      identityB: fromPgBytea("\\x" + "33".repeat(32)),
    });
    const otherUser = await safetyCode({ ...ALICE, userB: "carol" });
    expect(otherIdentity).not.toBe(await safetyCode(ALICE));
    expect(otherUser).not.toBe(await safetyCode(ALICE));
  });

  it("changes when only the encryption key changes", async () => {
    const different = { ...ALICE, encryptionB: new Uint8Array(32).fill(0x55) };
    expect(await safetyCode(different)).not.toBe(await safetyCode(ALICE));
  });

  it("always formats as four space-separated groups of three digits", async () => {
    const code = await safetyCode({
      ...ALICE,
      userA: "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e4f",
      identityA: new Uint8Array(32),
      userB: "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e5f",
      identityB: fromPgBytea("\\x" + "ff".repeat(32)),
    });
    expect(code).toMatch(/^\d{3}( \d{3}){3}$/);
    expect(code.replaceAll(" ", "")).toHaveLength(12);
  });
});

describe("deviceApprovalCommitment", () => {
  it("returns 32 bytes and changes with every input", async () => {
    const device = {
      userId: "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e4f",
      ephemeralPublicRaw: fromPgBytea("\\x" + "ab".repeat(32)),
      requesterNonce: fromPgBytea("\\x" + "11".repeat(32)),
    };
    const commitment = await deviceApprovalCommitment(device);
    expect(commitment).toHaveLength(32);
    expect(
      await deviceApprovalCommitment({ ...device, userId: "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e5f" }),
    ).not.toEqual(commitment);
    expect(
      await deviceApprovalCommitment({
        ...device,
        ephemeralPublicRaw: fromPgBytea("\\x" + "cd".repeat(32)),
      }),
    ).not.toEqual(commitment);
    expect(
      await deviceApprovalCommitment({ ...device, requesterNonce: fromPgBytea("\\x" + "33".repeat(32)) }),
    ).not.toEqual(commitment);
  });
});

describe("deviceApprovalCode", () => {
  it("formats six digits as two groups of three", async () => {
    const code = await deviceApprovalCode({
      userId: "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e4f",
      requestId: "req-1",
      ephemeralPublicRaw: fromPgBytea("\\x" + "ab".repeat(32)),
      requesterNonce: fromPgBytea("\\x" + "11".repeat(32)),
      approverNonce: fromPgBytea("\\x" + "22".repeat(32)),
    });
    expect(code).toMatch(/^\d{3} \d{3}$/);
  });

  it("changes with the approver nonce and the other inputs", async () => {
    const device = {
      userId: "0189d1a1-1a2b-7c3d-8e4f-9a0b1c2d3e4f",
      requestId: "req-1",
      ephemeralPublicRaw: fromPgBytea("\\x" + "ab".repeat(32)),
      requesterNonce: fromPgBytea("\\x" + "11".repeat(32)),
      approverNonce: fromPgBytea("\\x" + "22".repeat(32)),
    };
    const code = await deviceApprovalCode(device);
    expect(await deviceApprovalCode({ ...device, approverNonce: fromPgBytea("\\x" + "44".repeat(32)) })).not.toBe(code);
    expect(await deviceApprovalCode({ ...device, requestId: "req-2" })).not.toBe(code);
    expect(
      await deviceApprovalCode({ ...device, ephemeralPublicRaw: fromPgBytea("\\x" + "cd".repeat(32)) }),
    ).not.toBe(code);
  });
});

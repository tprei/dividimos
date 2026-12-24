import { describe, expect, it } from "vitest";

import { fromPgBytea } from "@/shared/kernel/bytes";
import { deviceApprovalCode, deviceApprovalCommitment } from "./device-approval-code";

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

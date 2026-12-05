import { describe, expect, it } from "vitest";
import { toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { decodeGroupKeyringState, decodeMyKeyringState } from "./keyring-wire";
import { G1, makeKeys, ME, signedProofRow } from "./keys-test-fixtures";

describe("keyring state epochs", () => {
  const myState = { groups: [], wraps: [], pending: [] };
  const groupState = { currentEpoch: 1, rotationRequiredAt: null, members: [], pending: [], myWraps: [] };
  const signedProof = async () =>
    signedProofRow(await makeKeys(), {
      groupId: G1,
      epoch: 1,
      creatorId: ME,
      raw: utf8("0123456789abcdef0123456789abcdef"),
    });

  it("decodes both states with committed epochs", async () => {
    const proof = await signedProof();
    expect(decodeMyKeyringState({ ...myState, epochs: [proof] }).ok).toBe(true);
    expect(decodeGroupKeyringState({ ...groupState, epochs: [proof] }).ok).toBe(true);
  });

  it("requires epochs in both states", () => {
    expect(decodeMyKeyringState(myState).ok).toBe(false);
    expect(decodeGroupKeyringState(groupState).ok).toBe(false);
  });

  it("rejects malformed epochs in both states", async () => {
    const proof = await signedProof();
    const malformed = [
      {},
      [{ ...proof, commitment: toPgBytea(new Uint8Array(31)) }],
      [{ ...proof, signature: toPgBytea(new Uint8Array(63)) }],
      [{ ...proof, epoch: 0 }],
      [{ ...proof, extra: true }],
    ];
    for (const epochs of malformed) {
      expect(decodeMyKeyringState({ ...myState, epochs }).ok).toBe(false);
      expect(decodeGroupKeyringState({ ...groupState, epochs }).ok).toBe(false);
    }
  });

  it("still rejects unknown top-level keys beside epochs", () => {
    expect(decodeMyKeyringState({ ...myState, epochs: [], extra: [] }).ok).toBe(false);
    expect(decodeGroupKeyringState({ ...groupState, epochs: [], extra: [] }).ok).toBe(false);
  });
});

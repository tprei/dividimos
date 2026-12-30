import { describe, expect, it } from "vitest";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { wireMutations } from "@/test/wire-mutations";
import { decodeGroupKeyringState, decodeMyKeyringState } from "./keyring-wire";
import { G1, makeKeys, ME, signedProofRow } from "@/test/keys-test-fixtures";

const MEMBER = { userId: ME, status: "accepted", generation: 1 };
const WRAP = { groupId: G1, epoch: 1, sealed: toPgBytea(new Uint8Array(1)) };
const MY_WRAP = { epoch: 1, sealed: toPgBytea(new Uint8Array(1)) };
const PENDING = { groupId: G1, userId: ME, generation: 1 };
const EPOCH = {
  groupId: G1,
  epoch: 1,
  creatorId: ME,
  creatorGeneration: 1,
  commitment: toPgBytea(new Uint8Array(32).fill(1)),
  signature: toPgBytea(new Uint8Array(64).fill(2)),
};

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

  it("accepts only the epoch mutations the old decoder accepted", () => {
    const accepted = wireMutations(EPOCH)
      .filter(
        (m) =>
          decodeMyKeyringState({ ...myState, epochs: [m.value] }).ok &&
          decodeGroupKeyringState({ ...groupState, epochs: [m.value] }).ok,
      )
      .map((m) => m.label);
    expect(accepted).toEqual([
      "groupId=x",
      "groupId=bytea",
      "groupId=badBytea",
      "epoch=1",
      "epoch=2^31",
      "epoch=2^53",
      "creatorId=x",
      "creatorId=bytea",
      "creatorId=badBytea",
      "creatorGeneration=1",
      "creatorGeneration=2^31",
      "creatorGeneration=2^53",
    ]);
  });

  it("accepts only the member mutations the old decoder accepted", () => {
    const accepted = wireMutations(MEMBER)
      .filter((m) => decodeGroupKeyringState({ ...groupState, epochs: [], members: [m.value] }).ok)
      .map((m) => m.label);
    expect(accepted).toEqual([
      "userId=x",
      "userId=bytea",
      "userId=badBytea",
      "generation=null",
      "generation=1",
      "generation=2^31",
      "generation=2^53",
    ]);
  });

  it("accepts only the wrap mutations the old decoder accepted", () => {
    const accepted = wireMutations(WRAP)
      .filter((m) => decodeMyKeyringState({ ...myState, epochs: [], wraps: [m.value] }).ok)
      .map((m) => m.label);
    expect(accepted).toEqual([
      "groupId=x",
      "groupId=bytea",
      "groupId=badBytea",
      "epoch=1",
      "epoch=2^31",
      "epoch=2^53",
      "sealed=bytea",
    ]);
  });

  it("accepts only the top-level mutations of my keyring state", () => {
    const valid = { groups: [], wraps: [], pending: [], epochs: [] };
    expect(
      wireMutations(valid)
        .filter((m) => decodeMyKeyringState(m.value).ok)
        .map((m) => m.label),
    ).toEqual(["groups=array", "wraps=array", "pending=array", "epochs=array"]);
  });

  it("accepts only the top-level mutations of the group keyring state", () => {
    const valid = { currentEpoch: 1, rotationRequiredAt: null, members: [], pending: [], myWraps: [], epochs: [] };
    expect(
      wireMutations(valid)
        .filter((m) => decodeGroupKeyringState(m.value).ok)
        .map((m) => m.label),
    ).toEqual([
      "currentEpoch=null",
      "currentEpoch=1",
      "currentEpoch=2^31",
      "currentEpoch=2^53",
      "rotationRequiredAt=null",
      "rotationRequiredAt=empty",
      "rotationRequiredAt=x",
      "rotationRequiredAt=bytea",
      "rotationRequiredAt=badBytea",
      "members=array",
      "pending=array",
      "myWraps=array",
      "epochs=array",
    ]);
  });

  describe("checks discarded keyring rows", () => {
    it("rejects a commitment of 33 bytes and a signature of 65 bytes", async () => {
      const proof = await signedProof();
      expect(
        decodeMyKeyringState({ ...myState, epochs: [{ ...proof, commitment: toPgBytea(new Uint8Array(33)) }] }).ok,
      ).toBe(false);
      expect(
        decodeGroupKeyringState({ ...groupState, epochs: [{ ...proof, signature: toPgBytea(new Uint8Array(65)) }] }).ok,
      ).toBe(false);
    });

    it("accepts a null member generation and rejects a member generation of zero", () => {
      expect(
        decodeGroupKeyringState({ ...groupState, epochs: [], members: [{ ...MEMBER, generation: null }] }).ok,
      ).toBe(true);
      expect(decodeGroupKeyringState({ ...groupState, epochs: [], members: [{ ...MEMBER, generation: 0 }] }).ok).toBe(
        false,
      );
    });

    it("rejects wraps, my wraps and pending reshares below epoch one", () => {
      expect(decodeMyKeyringState({ ...myState, epochs: [], wraps: [{ ...WRAP, epoch: 0 }] }).ok).toBe(false);
      expect(decodeGroupKeyringState({ ...groupState, epochs: [], myWraps: [{ ...MY_WRAP, epoch: 0 }] }).ok).toBe(
        false,
      );
      expect(decodeMyKeyringState({ ...myState, epochs: [], pending: [{ ...PENDING, generation: 0 }] }).ok).toBe(false);
      expect(decodeGroupKeyringState({ ...groupState, epochs: [], pending: [{ ...PENDING, generation: 0 }] }).ok).toBe(
        false,
      );
    });

    it("accepts only the my-wrap mutations the old decoder accepted", () => {
      const accepted = wireMutations(MY_WRAP)
        .filter((m) => decodeGroupKeyringState({ ...groupState, epochs: [], myWraps: [m.value] }).ok)
        .map((m) => m.label);
      expect(accepted).toEqual(["epoch=1", "epoch=2^31", "epoch=2^53", "sealed=bytea"]);
    });

    it("accepts only the pending mutations the old decoder accepted", () => {
      const accepted = wireMutations(PENDING)
        .filter(
          (m) =>
            decodeMyKeyringState({ ...myState, epochs: [], pending: [m.value] }).ok &&
            decodeGroupKeyringState({ ...groupState, epochs: [], pending: [m.value] }).ok,
        )
        .map((m) => m.label);
      expect(accepted).toEqual([
        "groupId=x",
        "groupId=bytea",
        "groupId=badBytea",
        "userId=x",
        "userId=bytea",
        "userId=badBytea",
        "generation=1",
        "generation=2^31",
        "generation=2^53",
      ]);
    });

    it("keeps pending members and omits my wraps from the group state", () => {
      const decoded = decodeGroupKeyringState({
        ...groupState,
        epochs: [],
        members: [MEMBER],
        pending: [PENDING],
        myWraps: [MY_WRAP],
      });
      expect(decoded.ok ? Object.keys(decoded.value).sort() : null).toEqual([
        "currentEpoch",
        "epochs",
        "members",
        "pending",
        "rotationRequiredAt",
      ]);
      expect(decoded.ok ? decoded.value.pending : null).toEqual([PENDING]);
    });
  });
});

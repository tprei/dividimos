import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes } from "@/lib/e2ee/aead";
import { toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { type EpochProof, makeEpochProof } from "@/lib/e2ee/epoch-proof";
import { generateEncryptionKeyPair, hpkeSeal } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey, sign } from "@/lib/e2ee/identity";
import { KEYRING_WRAP_INFO, endorsementMessage, keyringWrapAad } from "@/lib/e2ee/labels";
import { anonClient } from "@/lib/ledger/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { authenticateAs, createGroup, createTestUsers, type TestUser, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type WireProof = {
  groupId: string;
  epoch: number;
  creatorId: string;
  creatorGeneration: number;
  commitment: string;
  signature: string;
};

type GroupState = { current_epoch: number | null; rotation_required: boolean; epochs: number };

type Account = { generation: number; signingKey: CryptoKey; encryptionPublicRaw: Uint8Array };

type KeyringInput = { actor: TestUser; groupId: string; epoch: number; wrapped: TestUser[] };

const accounts = new Map<string, Account>();

function wireOf(proof: EpochProof): WireProof {
  return {
    groupId: proof.groupId,
    epoch: proof.epoch,
    creatorId: proof.creatorId,
    creatorGeneration: proof.creatorGeneration,
    commitment: toPgBytea(proof.commitment),
    signature: toPgBytea(proof.signature),
  };
}

// A second registration supersedes the active generation, which makes it a real rekey.
async function registerAccount(user: TestUser): Promise<Account> {
  const generation = (accounts.get(user.id)?.generation ?? 0) + 1;
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  const signingKey = await importSigningKey(identity.privatePkcs8);
  const endorsement = await sign(
    signingKey,
    endorsementMessage(user.id, generation, identity.publicRaw, encryption.publicRaw),
  );
  const registered = await rpcOk<{ generation: number }>(authenticateAs(user), "register_account_keys", {
    p_identity_public_key: toPgBytea(identity.publicRaw),
    p_encryption_public_key: toPgBytea(encryption.publicRaw),
    p_endorsement: toPgBytea(endorsement),
    p_device_label: "Principal",
  });
  expect(registered.generation).toBe(generation);
  const account = { generation, signingKey, encryptionPublicRaw: encryption.publicRaw };
  accounts.set(user.id, account);
  return account;
}

async function keyringArgs({ actor, groupId, epoch, wrapped }: KeyringInput) {
  const creator = accounts.get(actor.id) ?? (await registerAccount(actor));
  const raw = generateSymmetricKeyBytes();
  const proof = await makeEpochProof({
    groupId,
    epoch,
    creatorId: actor.id,
    creatorGeneration: creator.generation,
    raw,
    signingKey: creator.signingKey,
  });
  const wraps = await Promise.all(
    wrapped.map(async (user) => {
      const recipient = accounts.get(user.id) ?? (await registerAccount(user));
      const sealed = await hpkeSeal({
        recipientPublicRaw: recipient.encryptionPublicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(groupId, epoch, user.id, recipient.generation),
        plaintext: raw,
      });
      return { epoch, recipientId: user.id, recipientGeneration: recipient.generation, sealed: toPgBytea(sealed) };
    }),
  );
  return {
    proof,
    args: {
      p_group_id: groupId,
      p_wraps: wraps,
      p_commitment: toPgBytea(proof.commitment),
      p_signature: toPgBytea(proof.signature),
      p_creator_generation: creator.generation,
    },
  };
}

async function initializedGroup(owner: TestUser, invitee: TestUser): Promise<{ groupId: string; first: WireProof }> {
  const { groupId } = await createGroup(owner, "Comprometido", [invitee.id]);
  const { args, proof } = await keyringArgs({ actor: owner, groupId, epoch: 1, wrapped: [owner, invitee] });
  await rpcOk(authenticateAs(owner), "initialize_group_keyring", args);
  return { groupId, first: wireOf(proof) };
}

function rotateErrorCode(client: SupabaseClient, args: Record<string, unknown>): Promise<string> {
  return rpcErrorCode(client, "rotate_group_epoch", { p_expected_epoch: 1, ...args });
}

async function groupState(groupId: string): Promise<GroupState> {
  const result = await withPg((db) =>
    db.query<GroupState>(
      "select g.current_epoch, g.rotation_required_at is not null as rotation_required, " +
        "(select count(*)::int from public.group_epochs e where e.group_id = g.id) as epochs " +
        "from public.groups g where g.id = $1",
      [groupId],
    ),
  );
  return result.rows[0];
}

async function requireGroupRotation(groupId: string): Promise<void> {
  const { rowCount } = await withPg((db) =>
    db.query("UPDATE public.groups SET rotation_required_at = now() WHERE id = $1", [groupId]),
  );
  if (rowCount !== 1) throw new Error(`requireGroupRotation: ${groupId} is not a group`);
}

describe.skipIf(!isIntegrationTestReady)("committed epoch proofs", () => {
  describe("initialize_group_keyring", () => {
    it("refuses a caller outside the group", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId } = await createGroup(ana, "Comprometido", [bruno.id]);
      const { args } = await keyringArgs({ actor: carla, groupId, epoch: 1, wrapped: [ana, bruno] });

      expect(await rpcErrorCode(authenticateAs(carla), "initialize_group_keyring", args)).toBe("not_a_member");
      expect(await groupState(groupId)).toEqual({ current_epoch: null, rotation_required: false, epochs: 0 });
    });

    it("refuses a group that already has a keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 1, wrapped: [ana, bruno] });

      expect(await rpcErrorCode(authenticateAs(ana), "initialize_group_keyring", args)).toBe("keyring_exists");
      expect(await groupState(groupId)).toEqual({ current_epoch: 1, rotation_required: false, epochs: 1 });
    });
  });

  describe("rotate_group_epoch", () => {
    it("stores the next epoch's proof and clears the rotation flag", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId, first } = await initializedGroup(ana, bruno);
      await requireGroupRotation(groupId);
      const { args, proof } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });

      const result = await rpcOk<{ epoch: number }>(authenticateAs(ana), "rotate_group_epoch", {
        ...args,
        p_expected_epoch: 1,
      });

      expect(result).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toEqual({ current_epoch: 2, rotation_required: false, epochs: 2 });
      const state = await rpcOk<{ epochs: WireProof[] }>(authenticateAs(bruno), "get_group_keyring_state", {
        p_group_id: groupId,
      });
      expect(state.epochs).toEqual([first, wireOf(proof)]);
    });

    it("refuses a caller outside the group", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: carla, groupId, epoch: 2, wrapped: [ana, bruno] });

      expect(await rotateErrorCode(authenticateAs(carla), args)).toBe("not_a_member");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it.each([
      { code: "stale_epoch", label: "a stale expected epoch", override: { p_expected_epoch: 2 } },
      { code: "stale_account_key", label: "a stale creator generation", override: { p_creator_generation: 2 } },
    ])("refuses $label when rotating", async ({ code, override }) => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await requireGroupRotation(groupId);

      expect(await rotateErrorCode(authenticateAs(ana), { ...args, ...override })).toBe(code);
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });
    });

    it("refuses wraps sealed to a superseded recipient generation and accepts the active re-wrap", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await initializedGroup(ana, bruno);
      const { args } = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      await requireGroupRotation(groupId);
      await registerAccount(bruno);

      const client = authenticateAs(ana);
      expect(await rotateErrorCode(client, args)).toBe("incomplete_wraps");
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 1, epochs: 1 });

      const rewrapped = await keyringArgs({ actor: ana, groupId, epoch: 2, wrapped: [ana, bruno] });
      const rotated = await rpcOk<{ epoch: number }>(client, "rotate_group_epoch", {
        ...rewrapped.args,
        p_expected_epoch: 1,
      });
      expect(rotated).toEqual({ epoch: 2 });
      expect(await groupState(groupId)).toMatchObject({ current_epoch: 2, epochs: 2 });
    });
  });

  describe("keyring proof reads", () => {
    it("refuses outsiders on group proof reads", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const { groupId } = await initializedGroup(ana, bruno);

      const outsider = await rpcErrorCode(authenticateAs(carla), "get_group_keyring_state", { p_group_id: groupId });
      expect(outsider).toBe("not_a_member");
    });
  });

  describe("keyring RPCs for anonymous callers", () => {
    const groupId = crypto.randomUUID();
    const proofArgs = { p_commitment: hex(32), p_signature: hex(64), p_creator_generation: 1 };

    it.each([
      { fn: "initialize_group_keyring", args: { p_group_id: groupId, p_wraps: [], ...proofArgs } },
      { fn: "rotate_group_epoch", args: { p_group_id: groupId, p_expected_epoch: 1, p_wraps: [], ...proofArgs } },
      { fn: "get_group_keyring_state", args: { p_group_id: groupId } },
      { fn: "get_my_keyring_state", args: {} },
    ])("denies anonymous callers of $fn", async ({ fn, args }) => {
      expect(await rpcErrorCode(anonClient(), fn, args)).toMatch(/permission denied/i);
    });
  });
});

import { describe, expect, it } from "vitest";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUsers, requireGroupRotation, withPg } from "@/test/integration-helpers";
import { generationKey, registerGeneration } from "./rpc-group-keyring-test-support";

const byUserId = (a: { userId: string }, b: { userId: string }) =>
  a.userId < b.userId ? -1 : 1;

describe.skipIf(!isIntegrationTestReady)("group keyring RPC authorization", () => {
  it("denies keyring writes to outsiders and hides group existence from keyring reads", async () => {
    const [member, outsider] = await createTestUsers(2);
    const groupId = await createKeyedGroup({
      owner: member,
      accepted: [],
      name: "Grupo fechado",
    });

    const memberClient = authenticateAs(member);
    const outsiderClient = authenticateAs(outsider);
    const missingGroup = crypto.randomUUID();

    for (const [target, error] of [[groupId, "not_a_member"], [missingGroup, "group_not_found"]]) {
      await expect(
        rpcErrorCode(outsiderClient, "initialize_group_keyring", {
          p_group_id: target,
          p_wraps: [],
          p_commitment: null,
          p_signature: null,
          p_creator_generation: null,
        }),
      ).resolves.toBe(error);
    }
    await expect(
      rpcErrorCode(outsiderClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [],
      }),
    ).resolves.toBe("not_a_member");
    await expect(
      rpcErrorCode(outsiderClient, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: [],
        p_commitment: null,
        p_signature: null,
        p_creator_generation: null,
      }),
    ).resolves.toBe("not_a_member");
    await expect(
      rpcErrorCode(outsiderClient, "get_group_keyring_state", { p_group_id: groupId }),
    ).resolves.toBe("not_a_member");

    // A missing group must be indistinguishable from a real group the caller
    // does not belong to: one denial code, no existence oracle.
    await expect(
      rpcErrorCode(memberClient, "get_group_keyring_state", { p_group_id: missingGroup }),
    ).resolves.toBe("not_a_member");

    await expect(
      rpcErrorCode(outsiderClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: member.id,
        p_generation: 1,
        p_wraps: [],
      }),
    ).resolves.toBe("not_a_member");
  });
});

describe.skipIf(!isIntegrationTestReady)("group keyring lifecycle", () => {
  it("stores epoch 1 wraps for every member's active generation on create", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceClient = authenticateAs(alice);

    const state = await rpcOk<{
      currentEpoch: number | null;
      rotationRequiredAt: string | null;
      members: Array<{ userId: string; status: string; generation: number | null }>;
      pending: Array<{ groupId: string; userId: string; generation: number }>;
      myWraps: Array<{ epoch: number; sealed: string }>;
    }>(aliceClient, "get_group_keyring_state", { p_group_id: groupId });

    expect(state.currentEpoch).toBe(1);
    expect(state.rotationRequiredAt).toBeNull();
    expect([...state.members].sort(byUserId)).toEqual(
      [
        { userId: alice.id, status: "accepted", generation: 1 },
        { userId: bob.id, status: "accepted", generation: 1 },
      ].sort(byUserId),
    );
    expect(state.pending).toEqual([]);
    expect(state.myWraps).toEqual([{ epoch: 1, sealed: expect.stringMatching(/^\\x[0-9a-f]+$/) }]);

    const rows = await withPg(async (db) => {
      const epochs = await db.query<{ epoch: number; created_by: string }>(
        "select epoch, created_by from public.group_epochs where group_id = $1",
        [groupId],
      );
      const wraps = await db.query<{ recipient_id: string; recipient_generation: number }>(
        "select recipient_id, recipient_generation from public.keyring_wraps where group_id = $1 order by recipient_id",
        [groupId],
      );
      return { epochs: epochs.rows, wraps: wraps.rows };
    });
    expect(rows.epochs).toEqual([{ epoch: 1, created_by: alice.id }]);
    expect(rows.wraps).toHaveLength(2);
  });

  it("rejects initialization on an existing keyring before checking proof or wraps", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });

    await expect(
      rpcErrorCode(authenticateAs(alice), "initialize_group_keyring", {
        p_group_id: groupId,
        p_wraps: [],
        p_commitment: null,
        p_signature: null,
        p_creator_generation: null,
      }),
    ).resolves.toBe("keyring_exists");
  });

  it("rejects rotation with wraps for the current epoch instead of the next", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const recipients = [aliceActor.publicKey(), (await createE2eeActor(bob)).publicKey()];
    const wraps = await aliceActor.wrapEpochs(groupId, recipients);
    const { proof } = await aliceActor.prepareKeyring({ groupId, epoch: 2, recipients });
    await requireGroupRotation(groupId);

    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wraps,
        ...epochProofArgs(proof),
      }),
    ).resolves.toBe("incomplete_wraps");
  });

  it("rotation completeness needs one wrap per member, not two generations of one member", async () => {
    const [alice, bob] = await createTestUsers(2);
    const rotateGroupId = await createKeyedGroup({
      owner: bob,
      accepted: [alice],
      name: "Outro grupo",
    });
    const bobActor = await createE2eeActor(bob);
    const bobKey = bobActor.publicKey();
    const aliceFirst = (await createE2eeActor(alice)).publicKey();
    const aliceSecond = await generationKey(alice, 2);
    await registerGeneration(alice, 2, "Segunda geração");
    const bobClient = authenticateAs(bob);

    const twoGenerations = await bobActor.prepareKeyring({
      groupId: rotateGroupId,
      epoch: 2,
      recipients: [aliceFirst, aliceSecond],
    });
    await requireGroupRotation(rotateGroupId);
    await expect(
      rpcErrorCode(bobClient, "rotate_group_epoch", {
        p_group_id: rotateGroupId,
        p_expected_epoch: 1,
        p_wraps: twoGenerations.wraps,
        ...epochProofArgs(twoGenerations.proof),
      }),
    ).resolves.toBe("incomplete_wraps");

    const pair = await bobActor.prepareKeyring({
      groupId: rotateGroupId,
      epoch: 2,
      recipients: [aliceFirst, bobKey],
    });
    const aliceFirstWrap = pair.wraps.find((wrap) => wrap.recipientId === alice.id)!;
    await expect(
      rpcErrorCode(bobClient, "rotate_group_epoch", {
        p_group_id: rotateGroupId,
        p_expected_epoch: 1,
        p_wraps: [...pair.wraps, aliceFirstWrap],
        ...epochProofArgs(pair.proof),
      }),
    ).resolves.toBe("incomplete_wraps");
  });

  it("leaves out a member whose newest key is unendorsed and keeps them pending", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    await registerGeneration(bob, 2, "Aparelho novo");
    await requireGroupRotation(groupId);
    const { proof, wraps } = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceActor.publicKey()],
    });

    const client = authenticateAs(alice);
    const rotated = await rpcOk<{ epoch: number }>(client, "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: wraps,
      ...epochProofArgs(proof),
    });
    expect(rotated.epoch).toBe(2);

    const state = await rpcOk<{ pending: Array<{ userId: string; generation: number }> }>(
      client,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(state.pending).toEqual([expect.objectContaining({ userId: bob.id, generation: 2 })]);
  });

  it("still requires an endorsed newer key of a member", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    await registerGeneration(bob, 2, "Endossado", hex(64));
    await requireGroupRotation(groupId);
    const { proof, wraps } = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceActor.publicKey()],
    });

    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wraps,
        ...epochProofArgs(proof),
      }),
    ).resolves.toBe("incomplete_wraps");
  });

  it("refuses a superseded generation's wrap even when that member may be left out", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const bobFirst = (await createE2eeActor(bob)).publicKey();
    await registerGeneration(bob, 2, "Aparelho novo");
    await requireGroupRotation(groupId);
    const { proof, wraps } = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceActor.publicKey(), bobFirst],
    });

    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wraps,
        ...epochProofArgs(proof),
      }),
    ).resolves.toBe("incomplete_wraps");
  });
});

describe.skipIf(!isIntegrationTestReady)("upload_self_wraps", () => {
  it("accepts only the caller's own wraps for their active generation", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const bobKey = (await createE2eeActor(bob)).publicKey();
    // Sealed before gen 2 exists: the gen-1 actor cannot sync the group afterwards.
    const [bobWrap] = await aliceActor.wrapEpochs(groupId, [bobKey]);
    const [own] = await aliceActor.wrapEpochs(groupId, [await generationKey(alice, 2)]);
    await registerGeneration(alice, 2, "Segundo aparelho");

    const aliceClient = authenticateAs(alice);

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [bobWrap],
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [{ ...own, recipientGeneration: 5 }],
      }),
    ).resolves.toBe("stale_account_key");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [{ ...own, recipientGeneration: 1 }],
      }),
    ).resolves.toBe("stale_account_key");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [{ ...own, epoch: 9 }],
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [own, own],
      }),
    ).resolves.toBe("invalid_argument");

    await rpcOk(aliceClient, "upload_self_wraps", {
      p_group_id: groupId,
      p_wraps: [own],
    });

    const state = await rpcOk<{ myWraps: Array<{ epoch: number; sealed: string }> }>(
      aliceClient,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(state.myWraps).toEqual([{ epoch: 1, sealed: expect.stringMatching(/^\\x/) }]);
  });

  it("rejects a caller whose account keys are all superseded", async () => {
    const [alice, retired] = await createTestUsers(2);
    await createE2eeActor(retired);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [retired] });
    await withPg((db) =>
      db.query("update public.account_keys set superseded_at = now() where user_id = $1", [retired.id]),
    );

    await expect(
      rpcErrorCode(authenticateAs(retired), "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [],
      }),
    ).resolves.toBe("no_account_keys");
  });
});

describe.skipIf(!isIntegrationTestReady)("group keyring RPC anonymous denial", () => {
  it("refuses anonymous execution of every group keyring RPC", async () => {
    await withPg(async (db) => {
      await db.query("begin");
      try {
        await db.query("set local role anon");
        for (const [rpc, args] of [
          ["initialize_group_keyring", "null::uuid, '[]'::jsonb, null::bytea, null::bytea, null::integer"],
          ["upload_self_wraps", "null::uuid, '[]'::jsonb"],
          ["rotate_group_epoch", "null::uuid, 1, '[]'::jsonb, null::bytea, null::bytea, null::integer"],
        ] as const) {
          await db.query("savepoint anon_call");
          await expect(db.query(`select public.${rpc}(${args})`)).rejects.toMatchObject({
            code: "42501",
            message: `permission denied for function ${rpc}`,
          });
          await db.query("rollback to savepoint anon_call");
          await db.query("release savepoint anon_call");
        }
      } finally {
        await db.query("rollback");
      }
    });
  });
});

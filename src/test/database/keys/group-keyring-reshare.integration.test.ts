import { describe, expect, it } from "vitest";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUser, createTestUsers, withPg } from "@/test/integration-helpers";
import { registerGeneration } from "@/test/rpc-group-keyring-test-support";

const byGroupId = (a: { groupId: string }, b: { groupId: string }) =>
  a.groupId < b.groupId ? -1 : 1;

describe.skipIf(!isIntegrationTestReady)("reshare requests", () => {
  it("derives pending state, lets a peer fulfill it and proves the re-share retry", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const aliceActor = await createE2eeActor(alice);
    const bobActor = await createE2eeActor(bob);
    const aliceFirst = aliceActor.publicKey();
    const aliceClient = authenticateAs(alice);
    const bobClient = authenticateAs(bob);
    const carolClient = authenticateAs(carol);

    const aliceSecond = await registerGeneration(alice, 2, "Aparelho novo");
    const secondWraps = await bobActor.wrapEpochs(groupId, [aliceSecond]);
    const firstWraps = await bobActor.wrapEpochs(groupId, [aliceFirst]);

    // Pending is derived, not stored: bob sees alice waiting at her new
    // active generation; alice never sees herself.
    const bobView = () =>
      rpcOk<{ pending: Array<{ groupId: string; userId: string; generation: number }> }>(
        bobClient,
        "get_group_keyring_state",
        { p_group_id: groupId },
      );
    expect(await bobView()).toMatchObject({
      pending: [{ groupId, userId: alice.id, generation: 2 }],
    });
    const aliceView = await rpcOk<{ pending: Array<unknown> }>(
      aliceClient,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(aliceView.pending).toEqual([]);

    const carolView = await rpcOk<{
      pending: Array<{ groupId: string; userId: string; generation: number }>;
    }>(carolClient, "get_group_keyring_state", { p_group_id: groupId });
    expect(carolView.pending).toEqual([{ groupId, userId: alice.id, generation: 2 }]);

    await expect(
      rpcErrorCode(aliceClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: 2,
        p_wraps: secondWraps,
      }),
    ).resolves.toBe("invalid_operation");

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: 1,
        p_wraps: firstWraps,
      }),
    ).resolves.toBe("request_obsolete");

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: 2,
        p_wraps: [],
      }),
    ).resolves.toBe("incomplete_wraps");

    await rpcOk(bobClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: alice.id,
      p_generation: 2,
      p_wraps: secondWraps,
    });

    const stored = await withPg(async (db) => {
      const wraps = await db.query<{ recipient_generation: number; epoch: number }>(
        "select recipient_generation, epoch from public.keyring_wraps where group_id = $1 and recipient_id = $2 order by epoch, recipient_generation",
        [groupId, alice.id],
      );
      const events = await db.query<{ event: string }>(
        "select event from realtime.messages where topic = $1 and event = 'keyring'",
        [`group:${groupId}`],
      );
      return { wraps: wraps.rows, keyringEvents: events.rowCount };
    });
    expect(stored.wraps).toEqual([
      { recipient_generation: 1, epoch: 1 },
      { recipient_generation: 2, epoch: 1 },
    ]);
    expect(stored.keyringEvents).toBeGreaterThan(0);

    expect((await bobView()).pending).toEqual([]);

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: 2,
        p_wraps: secondWraps,
      }),
    ).resolves.toBe("request_obsolete");

    // Discarding records the authors of the discarded wraps: the recorded
    // author is barred, another peer can still re-fulfill.
    await rpcOk(aliceClient, "discard_my_wraps", { p_group_id: groupId });
    const discards = await withPg((db) =>
      db.query<{ user_id: string; generation: number; fulfilled_by: string }>(
        "select user_id, generation, fulfilled_by from public.keyring_discards " +
          "where group_id = $1 and user_id = $2",
        [groupId, alice.id],
      ),
    );
    expect(discards.rows).toEqual([
      { user_id: alice.id, generation: 2, fulfilled_by: bob.id },
    ]);
    expect(await bobView()).toMatchObject({
      pending: [{ groupId, userId: alice.id, generation: 2 }],
    });

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: 2,
        p_wraps: secondWraps,
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(carolClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: alice.id,
      p_generation: 2,
      p_wraps: secondWraps,
    });
    expect((await bobView()).pending).toEqual([]);

    // Drift is refused without leaking stale key material: an old generation
    // and an endorsed key both report obsolete.
    await registerGeneration(alice, 3, "Outro aparelho");
    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: 2,
        p_wraps: secondWraps,
      }),
    ).resolves.toBe("request_obsolete");

    const aliceEndorsed = await registerGeneration(alice, 4, "Endossado", hex(64));
    const endorsedView = await rpcOk<{
      pending: Array<{ groupId: string; userId: string; generation: number }>;
    }>(bobClient, "get_group_keyring_state", { p_group_id: groupId });
    expect(endorsedView.pending).toEqual([{ groupId, userId: alice.id, generation: 4 }]);

    await rpcOk(bobClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: alice.id,
      p_generation: 4,
      p_wraps: await bobActor.wrapEpochs(groupId, [aliceEndorsed]),
    });
    const endorsedWraps = await withPg((db) =>
      db.query<{ recipient_generation: number }>(
        "select recipient_generation from public.keyring_wraps " +
          "where group_id = $1 and recipient_id = $2 and recipient_generation = $3",
        [groupId, alice.id, 4],
      ),
    );
    expect(endorsedWraps.rows).toEqual([{ recipient_generation: 4 }]);
    expect((await bobView()).pending).toEqual([]);
  });

  it("serves groups, wraps and pending peers across groups", async () => {
    const [alice] = await createTestUsers(1);
    const otherGroupId = await createKeyedGroup({ owner: alice, accepted: [] });
    const groupId = await createKeyedGroup({ owner: alice, accepted: [] });

    const state = await rpcOk<{
      groups: Array<{ groupId: string; currentEpoch: number; rotationRequiredAt: string | null }>;
      wraps: Array<{ groupId: string; epoch: number; sealed: string }>;
      pending: Array<{ groupId: string; userId: string; generation: number }>;
      epochs: Array<{ groupId: string }>;
    }>(authenticateAs(alice), "get_my_keyring_state", {});
    expect([...state.groups].sort(byGroupId)).toEqual(
      [
        { groupId, currentEpoch: 1, rotationRequiredAt: null },
        { groupId: otherGroupId, currentEpoch: 1, rotationRequiredAt: null },
      ].sort(byGroupId),
    );
    expect([...state.wraps].sort(byGroupId)).toEqual(
      [
        { groupId, epoch: 1, sealed: expect.stringMatching(/^\\x/) },
        { groupId: otherGroupId, epoch: 1, sealed: expect.stringMatching(/^\\x/) },
      ].sort(byGroupId),
    );
    expect(state.pending).toEqual([]);
    const committedEpoch = (id: string) => ({
      groupId: id,
      epoch: 1,
      creatorId: alice.id,
      creatorGeneration: 1,
      commitment: expect.stringMatching(/^\\x/),
      signature: expect.stringMatching(/^\\x/),
    });
    expect([...state.epochs].sort(byGroupId)).toEqual(
      [committedEpoch(groupId), committedEpoch(otherGroupId)].sort(byGroupId),
    );
    const groupRead = await rpcOk<{ epochs: Array<{ groupId: string }> }>(
      authenticateAs(alice),
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(groupRead.epochs).toEqual([committedEpoch(groupId)]);

    const keylessUser = await createTestUser();
    expect(await rpcOk(authenticateAs(keylessUser), "get_my_keyring_state", {})).toEqual({
      groups: [],
      wraps: [],
      pending: [],
      epochs: [],
    });
  });

  it("pending covers generation 1 and endorsed keys and discard bars the recorded author", async () => {
    const [alice, bob, carol, dave] = await createTestUsers(4);
    const groupId = await createKeyedGroup({
      owner: carol, accepted: [alice, bob], invited: [dave], name: "Grupo teste",
    });
    const aliceActor = await createE2eeActor(alice);
    const bobActor = await createE2eeActor(bob);
    const bobFirst = bobActor.publicKey();
    const aliceClient = authenticateAs(alice);
    const bobClient = authenticateAs(bob);

    await rpcOk(bobClient, "discard_my_wraps", { p_group_id: groupId });
    const discards = await withPg((db) =>
      db.query<{ user_id: string; generation: number; fulfilled_by: string }>(
        "select user_id, generation, fulfilled_by from public.keyring_discards " +
          "where group_id = $1 and user_id = $2",
        [groupId, bob.id],
      ),
    );
    expect(discards.rows).toEqual([
      { user_id: bob.id, generation: 1, fulfilled_by: carol.id },
    ]);

    const alicePending = () =>
      rpcOk<{ pending: Array<{ groupId: string; userId: string; generation: number }> }>(
        aliceClient,
        "get_group_keyring_state",
        { p_group_id: groupId },
      );
    expect(await alicePending()).toMatchObject({
      pending: [{ groupId, userId: bob.id, generation: 1 }],
    });

    const daveView = await rpcOk<{ pending: Array<unknown> }>(
      authenticateAs(dave),
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(daveView.pending).toEqual([]);

    await rpcOk(aliceClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: bob.id,
      p_generation: 1,
      p_wraps: await aliceActor.wrapEpochs(groupId, [bobFirst]),
    });
    expect((await alicePending()).pending).toEqual([]);

    const bobSecond = await registerGeneration(bob, 2, "Endossado", hex(64));
    expect(await alicePending()).toMatchObject({
      pending: [{ groupId, userId: bob.id, generation: 2 }],
    });

    await rpcOk(aliceClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: bob.id,
      p_generation: 2,
      p_wraps: await aliceActor.wrapEpochs(groupId, [bobSecond]),
    });
    const stored = await withPg((db) =>
      db.query<{ recipient_generation: number }>(
        "select recipient_generation from public.keyring_wraps " +
          "where group_id = $1 and recipient_id = $2 order by recipient_generation",
        [groupId, bob.id],
      ),
    );
    expect(stored.rows).toEqual([
      { recipient_generation: 1 },
      { recipient_generation: 2 },
    ]);
    expect((await alicePending()).pending).toEqual([]);

    await rpcOk(bobClient, "discard_my_wraps", { p_group_id: groupId });
    const secondDiscards = await withPg((db) =>
      db.query<{ user_id: string; generation: number; fulfilled_by: string }>(
        "select user_id, generation, fulfilled_by from public.keyring_discards " +
          "where group_id = $1 and user_id = $2 order by generation",
        [groupId, bob.id],
      ),
    );
    expect(secondDiscards.rows).toEqual([
      { user_id: bob.id, generation: 1, fulfilled_by: carol.id },
      { user_id: bob.id, generation: 2, fulfilled_by: alice.id },
    ]);

    await expect(
      rpcErrorCode(aliceClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: bob.id,
        p_generation: 2,
        p_wraps: await aliceActor.wrapEpochs(groupId, [bobSecond]),
      }),
    ).resolves.toBe("invalid_operation");

    // The bar is per (group, user, generation): alice can still fulfill a
    // later generation of the same member.
    const bobThird = await registerGeneration(bob, 3, "Terceiro");
    await rpcOk(aliceClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: bob.id,
      p_generation: 3,
      p_wraps: await aliceActor.wrapEpochs(groupId, [bobThird]),
    });
  });
});

describe.skipIf(!isIntegrationTestReady)("reshare RPC denial coverage", () => {
  it("denies outsiders and anonymous callers for the reshare RPCs", async () => {
    const [owner, outsider] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner, accepted: [] });
    await expect(
      rpcErrorCode(authenticateAs(outsider), "discard_my_wraps", { p_group_id: groupId }),
    ).resolves.toBe("not_a_member");
    await withPg(async (db) => {
      await db.query("begin");
      try {
        await db.query("set local role anon");
        for (const [rpc, args] of [
          ["fulfill_reshare", "null::uuid, null::uuid, 1, '[]'::jsonb"],
          ["discard_my_wraps", "null::uuid"],
          ["get_group_keyring_state", "null::uuid"],
          ["get_my_keyring_state", ""],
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

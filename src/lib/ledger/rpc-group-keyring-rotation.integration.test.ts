import { describe, expect, it } from "vitest";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUsers, requireGroupRotation, withPg } from "@/test/integration-helpers";
import { registerGeneration } from "@/test/rpc-group-keyring-test-support";

describe.skipIf(!isIntegrationTestReady)("rotate_group_epoch", () => {
  it("rejects stale epochs and incomplete wrap sets", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const aliceKey = aliceActor.publicKey();
    const bobKey = (await createE2eeActor(bob)).publicKey();
    const full = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceKey, bobKey],
    });
    const partial = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceKey],
    });

    const client = authenticateAs(alice);
    await expect(
      rpcErrorCode(client, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 5,
        p_wraps: full.wraps,
        ...epochProofArgs(full.proof),
      }),
    ).resolves.toBe("stale_epoch");

    // The refusal above ran unflagged, so stale_epoch precedes the pending
    // flag; the flag below lets the wrap validation run.
    await requireGroupRotation(groupId);
    await expect(
      rpcErrorCode(client, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: partial.wraps,
        ...epochProofArgs(partial.proof),
      }),
    ).resolves.toBe("incomplete_wraps");
  });

  it("bumps the epoch, retires the invite link and broadcasts keyring", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const aliceKey = aliceActor.publicKey();
    const bobKey = (await createE2eeActor(bob)).publicKey();

    const client = authenticateAs(alice);
    await rpcOk(client, "create_invite_link", (await inviteLinkArgs(aliceActor, groupId)).args);

    await requireGroupRotation(groupId);

    const next = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceKey, bobKey],
    });
    const rotated = await rpcOk<{ epoch: number }>(client, "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: next.wraps,
      ...epochProofArgs(next.proof),
    });
    expect(rotated.epoch).toBe(2);

    const after = await withPg(async (db) => {
      const group = await db.query<{
        current_epoch: number;
        rotation_required_at: string | null;
      }>("select current_epoch, rotation_required_at::text from public.groups where id = $1", [
        groupId,
      ]);
      const links = await db.query<{ is_active: boolean }>(
        "select is_active from public.group_invite_links where group_id = $1",
        [groupId],
      );
      const wraps = await db.query<{ epoch: number; recipient_id: string }>(
        "select epoch, recipient_id from public.keyring_wraps where group_id = $1 order by epoch, recipient_id",
        [groupId],
      );
      const events = await db.query<{ event: string }>(
        "select event from realtime.messages where topic = $1 and event = 'keyring'",
        [`group:${groupId}`],
      );
      return {
        group: group.rows[0],
        links: links.rows,
        wraps: wraps.rows,
        keyringEvents: events.rowCount,
      };
    });

    expect(after.group.current_epoch).toBe(2);
    expect(after.group.rotation_required_at).toBeNull();
    expect(after.links).toEqual([{ is_active: false }]);
    expect(after.wraps.filter((w) => w.epoch === 2)).toHaveLength(2);
    expect(after.keyringEvents).toBeGreaterThan(0);

    const state = await rpcOk<{ currentEpoch: number; myWraps: Array<{ epoch: number }> }>(
      client,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(state.currentEpoch).toBe(2);
    expect(state.myWraps.map((w) => w.epoch)).toEqual([1, 2]);
  });

  it("rotates a pending flag regardless of a spent group rotation bucket and an earlier rotation", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const aliceActor = await createE2eeActor(alice);
    const aliceKey = aliceActor.publicKey();
    const carolKey = (await createE2eeActor(carol)).publicKey();

    await withPg((db) =>
      db.query(
        "insert into public.rate_limit_counters (bucket, subject, window_start, count) " +
          "values ('keyring.rotate', $1, now(), 12) " +
          "on conflict (bucket, subject) do update set count = 12, window_start = now()",
        [groupId],
      ),
    );

    // A real departure flags the group; the spent rollup never gets consulted.
    await rpcOk(authenticateAs(bob), "leave_group", { p_group_id: groupId });
    const first = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceKey, carolKey],
    });
    const rotated = await rpcOk<{ epoch: number }>(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: first.wraps,
      ...epochProofArgs(first.proof),
    });
    expect(rotated.epoch).toBe(2);
    const flagAfterFirst = await withPg((db) =>
      db.query<{ rotation_required_at: string | null }>(
        "select rotation_required_at::text from public.groups where id = $1",
        [groupId],
      ),
    );
    expect(flagAfterFirst.rows[0].rotation_required_at).toBeNull();

    await rpcOk(authenticateAs(carol), "leave_group", { p_group_id: groupId });
    const second = await aliceActor.prepareKeyring({ groupId, epoch: 3, recipients: [aliceKey] });
    const rotatedAgain = await rpcOk<{ epoch: number }>(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 2,
      p_wraps: second.wraps,
      ...epochProofArgs(second.proof),
    });
    expect(rotatedAgain.epoch).toBe(3);

    // With the flag answered, the owner keeps writing to the ledger.
    await aliceActor.createExpense(lunchExpense(groupId, [alice.id]));
    await expectActorsAgree([aliceActor], groupId);

    const bucket = await withPg((db) =>
      db.query<{ count: number }>(
        "select count from public.rate_limit_counters where bucket = 'keyring.rotate' and subject = $1",
        [groupId],
      ),
    );
    expect(bucket.rows).toEqual([{ count: 12 }]);
  });

  it("refuses an unflagged rotation with invalid_operation and changes nothing", async () => {
    const [alice, bob, outsider] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const aliceKey = aliceActor.publicKey();
    const bobKey = (await createE2eeActor(bob)).publicKey();
    const next = await aliceActor.prepareKeyring({ groupId, epoch: 2, recipients: [aliceKey, bobKey] });
    const args = {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: next.wraps,
      ...epochProofArgs(next.proof),
    };

    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", args),
    ).resolves.toBe("invalid_operation");

    const after = await withPg(async (db) => {
      const group = await db.query<{ current_epoch: number }>(
        "select current_epoch from public.groups where id = $1",
        [groupId],
      );
      const proofs = await db.query<{ epoch: number }>(
        "select epoch from public.group_epochs where group_id = $1",
        [groupId],
      );
      const wraps = await db.query<{ epoch: number }>(
        "select epoch from public.keyring_wraps where group_id = $1",
        [groupId],
      );
      return { current_epoch: group.rows[0].current_epoch, proofs: proofs.rows, wraps: wraps.rows };
    });
    expect(after).toEqual({ current_epoch: 1, proofs: [{ epoch: 1 }], wraps: [{ epoch: 1 }, { epoch: 1 }] });

    // The checks that precede the pending flag are unchanged for unflagged groups.
    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", { ...args, p_expected_epoch: 5 }),
    ).resolves.toBe("stale_epoch");
    await expect(
      rpcErrorCode(authenticateAs(outsider), "rotate_group_epoch", args),
    ).resolves.toBe("not_a_member");
  });

  it("accepts wraps to a member's active generation on rotate, then flags a newer one as pending", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const bobActor = await createE2eeActor(bob);
    const aliceKey = aliceActor.publicKey();
    const bobKey = bobActor.publicKey();
    await requireGroupRotation(groupId);

    const next = await aliceActor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [aliceKey, bobKey],
    });
    const rotated = await rpcOk<{ epoch: number }>(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: next.wraps,
      ...epochProofArgs(next.proof),
    });
    expect(rotated.epoch).toBe(2);

    const stored = await withPg(async (db) => {
      const bobWraps = await db.query<{ recipient_generation: number }>(
        "select recipient_generation from public.keyring_wraps where group_id = $1 and epoch = 2 and recipient_id = $2",
        [groupId, bob.id],
      );
      return bobWraps.rows;
    });
    expect(stored).toEqual([{ recipient_generation: 1 }]);

    await registerGeneration(bob, 2, "Aparelho novo");

    // bob's active generation has no wrap in the new epoch, so he stays
    // pending for a reshare; alice's does not. His own view never lists him.
    const bobState = await rpcOk<{ myWraps: Array<unknown>; pending: Array<unknown> }>(
      authenticateAs(bob),
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(bobState.myWraps).toEqual([]);
    expect(bobState.pending).toEqual([]);

    const aliceState = await rpcOk<{
      pending: Array<{ groupId: string; userId: string; generation: number }>;
    }>(authenticateAs(alice), "get_group_keyring_state", { p_group_id: groupId });
    expect(aliceState.pending).toEqual([{ groupId, userId: bob.id, generation: 2 }]);
  });

  it("rotate refuses beyond 1000 epochs", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const aliceActor = await createE2eeActor(alice);
    const aliceKey = aliceActor.publicKey();
    const bobKey = (await createE2eeActor(bob)).publicKey();

    const previous = await aliceActor.prepareKeyring({ groupId, epoch: 999, recipients: [aliceKey, bobKey] });
    const { p_commitment, p_signature } = epochProofArgs(previous.proof);
    await withPg((db) =>
      db.query(
        `with inserted_epoch as (
           insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
           select group_id, 999, created_by, $2::bytea, $3::bytea, creator_generation
           from public.group_epochs where group_id = $1 and epoch = 1
           returning group_id, epoch
         )
         update public.groups g set current_epoch = e.epoch from inserted_epoch e where g.id = e.group_id`,
        [groupId, p_commitment, p_signature],
      ),
    );

    await requireGroupRotation(groupId);
    const next = await aliceActor.prepareKeyring({
      groupId,
      epoch: 1000,
      recipients: [aliceKey, bobKey],
    });
    const rotated = await rpcOk<{ epoch: number }>(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 999,
      p_wraps: next.wraps,
      ...epochProofArgs(next.proof),
    });
    expect(rotated.epoch).toBe(1000);

    // The rotation above cleared the flag, so this refusal is unflagged and
    // still epoch_limit: that check precedes the pending-flag refusal.
    const beyond = await aliceActor.prepareKeyring({
      groupId,
      epoch: 1001,
      recipients: [aliceKey, bobKey],
    });
    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1000,
        p_wraps: beyond.wraps,
        ...epochProofArgs(beyond.proof),
      }),
    ).resolves.toBe("epoch_limit");
  });
});

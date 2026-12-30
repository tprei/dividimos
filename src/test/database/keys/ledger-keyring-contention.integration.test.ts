import { describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { fromBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { sign } from "@/keys/infrastructure/signing";
import { validateAccountBundle } from "@/keys/infrastructure/key-storage";
import { endorsementMessage } from "@/keys/infrastructure/labels";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { WireString } from "@/shared/kernel/wire";
import { decodeRegisteredKeys } from "@/keys/infrastructure/key-directory-wire";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { openE2eeActor, type E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense, payment, paymentFact } from "@/test/e2ee-actor-fixtures";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { deriveTestActorGenerationKeys } from "@/test/e2ee-actor-keys";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs,
  createE2eeActor,
  createTestUser,
  createTestUsers,
  inviteArgs,
  requireGroupRotation,
  signInSecondSession,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const LOCK_GROUP_SQL = "select id from public.groups where id = $1 for update";
const UPGRADE_SEED = new Uint8Array(32).fill(7);

describe.skipIf(!isIntegrationTestReady)("encrypted actors racing keyring changes", () => {
  const databaseUrl = process.env.SUPABASE_DB_URL ?? "";

  function race<T>(groupId: string, queryContains: string[], startRace: () => Promise<T>) {
    return forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains,
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      startRace,
    );
  }

  async function threeMembers() {
    const users = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: users[0], accepted: users.slice(1) });
    const [owner, peer, third] = await Promise.all(users.map(createE2eeActor));
    return { users, groupId, owner, peer, third };
  }

  async function leave(actor: E2eeActor, groupId: string) {
    return actorRpcValue(await actor.client.rpc("leave_group", { p_group_id: groupId }), decodeMutationAck);
  }

  async function prepareRotation(actor: E2eeActor, groupId: string, members: readonly E2eeActor[]) {
    const { proof, wraps } = await actor.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: members.map((member) => member.publicKey()),
    });
    const args = { p_group_id: groupId, p_expected_epoch: 1, p_wraps: wraps, ...epochProofArgs(proof) };
    return async () => actorRpcVoid(await actor.client.rpc("rotate_group_epoch", args));
  }

  async function keyringState(groupId: string) {
    return withPg(async (db) => {
      const group = await db.query<{ epoch: number; flagged: boolean }>(
        "SELECT current_epoch AS epoch, rotation_required_at IS NOT NULL AS flagged FROM public.groups WHERE id = $1",
        [groupId],
      );
      const creators = await db.query<{ createdBy: string }>(
        `SELECT created_by AS "createdBy" FROM public.group_epochs WHERE group_id = $1 ORDER BY epoch`,
        [groupId],
      );
      const wraps = await db.query<{ epoch: number; recipientId: string; generation: number; createdBy: string }>(
        `SELECT epoch, recipient_id AS "recipientId", recipient_generation AS generation, created_by AS "createdBy"
           FROM public.keyring_wraps WHERE group_id = $1 ORDER BY epoch, recipient_id, recipient_generation`,
        [groupId],
      );
      const missing = await db.query<{ userId: string; epoch: number }>(
        `SELECT gm.user_id AS "userId", e.epoch FROM public.group_members gm
           JOIN public.group_epochs e ON e.group_id = gm.group_id
           JOIN public.account_keys ak ON ak.user_id = gm.user_id AND ak.superseded_at IS NULL
          WHERE gm.group_id = $1 AND gm.status IN ('invited', 'accepted') AND NOT EXISTS (
            SELECT 1 FROM public.keyring_wraps w WHERE w.group_id = e.group_id AND w.epoch = e.epoch
               AND w.recipient_id = gm.user_id AND w.recipient_generation = ak.generation)`,
        [groupId],
      );
      return {
        ...group.rows[0],
        epochCreators: creators.rows.map(({ createdBy }) => createdBy),
        wraps: wraps.rows,
        missing: missing.rows,
      };
    });
  }

  it.each([
    { first: "append", code: "epoch_rotation_required" },
    { first: "rotation", code: "stale_epoch" },
  ] as const)(
    "refuses an append with $code when the $first reaches the lock first after a departure",
    async ({ first, code }) => {
      const {
        users: [ana, bruno],
        groupId,
        owner,
        peer,
        third,
      } = await threeMembers();
      await leave(third, groupId);
      const meal = lunchExpense(groupId, [bruno.id, ana.id]);
      const [append, rotation] = await Promise.all([
        peer.prepareExpense(meal),
        prepareRotation(owner, groupId, [owner, peer]),
      ]);
      const sends: Record<typeof first, () => Promise<unknown>> = { append: () => append.send(), rotation };

      const { result, contention } = await race(groupId, ["append_expense_version", "rotate_group_epoch"], () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: first === "append" ? "append_expense_version" : "rotate_group_epoch",
          first: sends[first],
          second: sends[first === "append" ? "rotation" : "append"],
        }),
      );

      expect(contention.observed).toBe(true);
      const refused = { status: "rejected", reason: { code } };
      expect(result).toMatchObject(
        first === "append" ? [refused, { status: "fulfilled" }] : [{ status: "fulfilled" }, refused],
      );
      expect(await keyringState(groupId)).toMatchObject({
        epoch: 2,
        flagged: false,
        epochCreators: [ana.id, ana.id],
        missing: [],
      });
      expect((await peer.sync(groupId)).expenses.has(meal.expenseId)).toBe(false);
      await peer.createExpense(meal);
      await expectActorsAgree([owner, peer], groupId, [expenseFact(meal)]);
    },
  );

  it("lets one of two members rotating from the same epoch win and refuses the other with stale_epoch", async () => {
    const { groupId, owner, peer, third } = await threeMembers();
    await leave(third, groupId);
    const rotations = await Promise.all([owner, peer].map((actor) => prepareRotation(actor, groupId, [owner, peer])));

    const { result, contention } = await race(groupId, ["rotate_group_epoch"], () =>
      Promise.allSettled(rotations.map((rotate) => rotate())),
    );

    expect(contention.observed).toBe(true);
    expect(result.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const ownerWon = result[0].status === "fulfilled";
    const [winner, loser] = ownerWon ? [owner, peer] : [peer, owner];
    expect(result[ownerWon ? 1 : 0]).toMatchObject({ status: "rejected", reason: { code: "stale_epoch" } });
    const state = await keyringState(groupId);
    expect(state).toMatchObject({
      epoch: 2,
      flagged: false,
      epochCreators: [owner.userId, winner.userId],
      missing: [],
    });
    expect(state.wraps.filter(({ epoch }) => epoch === 2).map(({ createdBy }) => createdBy)).toEqual([
      winner.userId,
      winner.userId,
    ]);
    const meal = lunchExpense(groupId, [loser.userId, winner.userId]);
    await loser.createExpense(meal);
    await expectActorsAgree([owner, peer], groupId, [expenseFact(meal)]);
  });

  it("lets the first of two members releasing one reshare fill every epoch and refuses the other with request_obsolete", async () => {
    const {
      users: [ana, , carla],
      groupId,
      owner,
      peer,
    } = await threeMembers();
    const meal = lunchExpense(groupId, [ana.id, carla.id]);
    await owner.createExpense(meal);
    await requireGroupRotation(groupId);
    expect(await owner.rotate(groupId)).toBe(2);
    const session = { userId: carla.id, client: authenticateAs(carla), seed: UPGRADE_SEED, generation: 2 };
    const { identity, encryption } = await deriveTestActorGenerationKeys(session);
    actorRpcValue(
      await session.client.rpc("register_account_keys", {
        p_identity_public_key: toPgBytea(identity.publicRaw),
        p_encryption_public_key: toPgBytea(encryption.publicRaw),
        p_device_label: "Navegador de teste",
      }),
      decodeRegisteredKeys,
    );
    const upgraded = await openE2eeActor(session);
    const releases = await Promise.all(
      [owner, peer].map(async (actor) => {
        const wraps = await actor.wrapEpochs(groupId, [upgraded.publicKey()]);
        return async () =>
          actorRpcVoid(
            await actor.client.rpc("fulfill_reshare", {
              p_group_id: groupId,
              p_user_id: carla.id,
              p_generation: 2,
              p_wraps: wraps,
            }),
          );
      }),
    );

    const { result, contention } = await race(groupId, ["fulfill_reshare"], () =>
      Promise.allSettled(releases.map((release) => release())),
    );

    expect(contention.observed).toBe(true);
    expect(result.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const ownerWon = result[0].status === "fulfilled";
    expect(result[ownerWon ? 1 : 0]).toMatchObject({ status: "rejected", reason: { code: "request_obsolete" } });
    const { wraps, missing } = await keyringState(groupId);
    expect(wraps.filter(({ recipientId, generation }) => recipientId === carla.id && generation === 2)).toEqual(
      [1, 2].map((epoch) => ({
        epoch,
        recipientId: carla.id,
        generation: 2,
        createdBy: ownerWon ? owner.userId : peer.userId,
      })),
    );
    expect(missing).toEqual([]);
    await expectActorsAgree([owner, peer, upgraded], groupId, [expenseFact(meal)]);
  });

  it.each(["invite", "rotation"] as const)(
    "keeps every member wrapped when the %s reaches the lock first and refuses the other with incomplete_wraps",
    async (first) => {
      const {
        users: [ana, bruno],
        groupId,
        owner,
        peer,
        third,
      } = await threeMembers();
      await requireGroupRotation(groupId);
      const diego = await createTestUser();
      const newcomer = await createE2eeActor(diego);
      const [invite, rotation] = await Promise.all([
        inviteArgs(ana, groupId, diego.id),
        prepareRotation(peer, groupId, [owner, peer, third]),
      ]);
      const sends: Record<typeof first, () => Promise<unknown>> = {
        invite: async () => actorRpcValue(await owner.client.rpc("invite_member", invite), decodeMutationAck),
        rotation,
      };

      const { result, contention } = await race(groupId, ["invite_member", "rotate_group_epoch"], () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: first === "invite" ? "invite_member" : "rotate_group_epoch",
          first: sends[first],
          second: sends[first === "invite" ? "rotation" : "invite"],
        }),
      );

      expect(contention.observed).toBe(true);
      expect(result).toMatchObject([
        { status: "fulfilled" },
        { status: "rejected", reason: { code: "incomplete_wraps" } },
      ]);
      const state = await keyringState(groupId);
      expect(state).toMatchObject({ epoch: first === "invite" ? 1 : 2, flagged: first === "invite", missing: [] });
      expect(state.wraps.some(({ recipientId }) => recipientId === diego.id)).toBe(first === "invite");
      if (first === "invite") {
        expect(await peer.rotate(groupId)).toBe(2);
        expect(await keyringState(groupId)).toMatchObject({ epoch: 2, flagged: false, missing: [] });
      }
      const meal = lunchExpense(groupId, [ana.id, bruno.id]);
      await owner.createExpense(meal);
      await expectActorsAgree(first === "invite" ? [owner, peer, third, newcomer] : [owner, peer, third], groupId, [
        expenseFact(meal),
      ]);
      if (first === "rotation") await expect(newcomer.sync(groupId)).rejects.toMatchObject({ code: "not_a_member" });
    },
  );

  it.each(["payment", "leave"] as const)(
    "refuses the leaver after departure and the next writer until rotation when the %s reaches the lock first",
    async (first) => {
      const {
        users: [ana, bruno, carla],
        groupId,
        owner,
        peer,
        third: leaver,
      } = await threeMembers();
      const lunch = lunchExpense(groupId, [ana.id, carla.id]);
      await owner.createExpense(lunch);
      const paid = payment({ groupId, fromId: carla.id, toUserId: ana.id, amountCents: 800 });
      const next = lunchExpense(groupId, [bruno.id, ana.id]);
      const [paying, afterLeaving, nextWrite] = await Promise.all([
        leaver.prepareSettlement(paid),
        leaver.prepareExpense(lunchExpense(groupId, [carla.id, ana.id])),
        peer.prepareExpense(next),
      ]);
      const sends: Record<typeof first, () => Promise<unknown>> = {
        payment: () => paying.send(),
        leave: () => leave(leaver, groupId),
      };

      const { result, contention } = await race(groupId, ["append_settlement", "leave_group"], () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: first === "payment" ? "append_settlement" : "leave_group",
          first: sends[first],
          second: sends[first === "payment" ? "leave" : "payment"],
        }),
      );

      expect(contention.observed).toBe(true);
      expect(result).toMatchObject(
        first === "payment"
          ? [{ status: "fulfilled" }, { status: "fulfilled" }]
          : [{ status: "fulfilled" }, { status: "rejected", reason: { code: "not_a_member" } }],
      );
      expect([...(await owner.sync(groupId)).settlements.keys()]).toEqual(
        first === "payment" ? [paid.settlementId] : [],
      );
      await expect(afterLeaving.send()).rejects.toMatchObject({ code: "not_a_member" });
      await expect(nextWrite.send()).rejects.toMatchObject({ code: "epoch_rotation_required" });
      expect(await owner.rotate(groupId)).toBe(2);
      await peer.createExpense(next);
      await expect(leaver.sync(groupId)).rejects.toMatchObject({ code: "not_a_member" });
      await expectActorsAgree([owner, peer], groupId, [
        expenseFact(lunch),
        ...(first === "payment" ? [paymentFact(paid)] : []),
        expenseFact(next),
      ]);
    },
  );

  it("refuses a rotation queued behind its own device's revocation and leaves the epoch unchanged", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const tabletUser = { ...ana };
    await signInSecondSession(tabletUser);
    const tablet = await createE2eeActor(tabletUser);
    const registered = await tablet.client.rpc("register_device", { p_label: "Tablet" });
    expect(registered.error).toBeNull();
    const { deviceId } = z.object({ deviceId: WireString }).parse(registered.data);
    const rotate = await prepareRotation(tablet, groupId, [owner, peer]);
    const { generation, signingKey } = await validateAccountBundle(fromBase64Url(owner.bundle().bundle));
    const next = await deriveTestActorGenerationKeys({
      seed: UPGRADE_SEED,
      userId: ana.id,
      generation: generation + 1,
    });
    const endorsement = await sign(
      signingKey,
      endorsementMessage(ana.id, generation + 1, next.identity.publicRaw, next.encryption.publicRaw),
    );
    const revoke = async () =>
      actorRpcVoid(
        await owner.client.rpc("revoke_device", {
          p_device_id: deviceId,
          p_identity_public_key: toPgBytea(next.identity.publicRaw),
          p_encryption_public_key: toPgBytea(next.encryption.publicRaw),
          p_endorsement: toPgBytea(endorsement),
          p_expected_generation: generation,
        }),
      );

    const { result, contention } = await race(groupId, ["revoke_device", "rotate_group_epoch"], () =>
      dispatchInOrder({
        databaseUrl,
        queryContains: "revoke_device",
        first: revoke,
        second: rotate,
      }),
    );

    expect(contention.observed).toBe(true);
    expect(result).toMatchObject([
      { status: "fulfilled" },
      { status: "rejected", reason: { code: "session_revoked" } },
    ]);
    const state = await keyringState(groupId);
    expect(state).toMatchObject({ epoch: 1, flagged: true, epochCreators: [ana.id] });
    expect(state.wraps.some(({ epoch }) => epoch === 2)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeWire, WireId } from "@/shared/kernel/wire";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  dmArgs,
  rpcDecoded,
  signInSecondSession,
  withPg,
} from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";

const DeviceIdSchema = z.pipe(
  z.object({ deviceId: WireId }),
  z.transform(({ deviceId }) => deviceId),
);

const topic = (groupId: string) => `group:${groupId}`;
const randomKey = (bytes: number) => toPgBytea(crypto.getRandomValues(new Uint8Array(bytes)));

type Budget = "keyring.departure" | "keyring.decline";

async function seedBudget(bucket: Budget, userId: string, count: number, ageSeconds = 0): Promise<void> {
  await withPg((db) =>
    db.query(
      `
    INSERT INTO public.rate_limit_counters (bucket, subject, window_start, count)
    VALUES ($1, $2, now() - make_interval(secs => $4), $3)
    ON CONFLICT (bucket, subject) DO UPDATE SET count = excluded.count, window_start = excluded.window_start
  `,
      [bucket, userId, count, ageSeconds],
    ),
  );
}

async function budgetSpent(bucket: Budget, userId: string): Promise<number | null> {
  const { rows } = await withPg((db) =>
    db.query<{ count: number }>("SELECT count FROM public.rate_limit_counters WHERE bucket = $1 AND subject = $2", [
      bucket,
      userId,
    ]),
  );
  return rows[0]?.count ?? null;
}

async function dmState(groupId: string) {
  const { rows } = await withPg((db) =>
    db.query<{ closed: boolean; flagged: boolean }>(
      "SELECT dm_closed_at IS NOT NULL AS closed, rotation_required_at IS NOT NULL AS flagged " +
        "FROM public.groups WHERE id = $1",
      [groupId],
    ),
  );
  return rows[0];
}

async function flaggedAmong(groupIds: readonly string[]): Promise<string[]> {
  const { rows } = await withPg((db) =>
    db.query<{ id: string }>(
      "SELECT id::text FROM public.groups WHERE id = ANY($1::uuid[]) AND rotation_required_at IS NOT NULL",
      [groupIds],
    ),
  );
  return rows.map((row) => row.id).sort();
}

async function keyringTopics(groupIds: readonly string[]): Promise<string[]> {
  const { rows } = await withPg((db) =>
    db.query<{ topic: string }>(
      "SELECT topic FROM realtime.messages WHERE topic = ANY($1::text[]) AND event = 'keyring'",
      [groupIds.map(topic)],
    ),
  );
  return rows.map((row) => row.topic).sort();
}

async function closedDmFixture() {
  const [ana, bruno, carla] = await createTestUsers(3);
  const owner = await createE2eeActor(ana);
  const { groupId: closedDmId } = await rpcDecoded(
    owner.client,
    "get_or_create_dm",
    await dmArgs(ana, bruno.id),
    decodeMutationAck,
  );
  await owner.createExpense(lunchExpense(closedDmId, [ana.id, bruno.id]));
  await rpcDecoded(authenticateAs(bruno), "decline_invitation", { p_group_id: closedDmId }, decodeMutationAck);
  const { groupId: openDmId } = await rpcDecoded(
    owner.client,
    "get_or_create_dm",
    await dmArgs(ana, carla.id),
    decodeMutationAck,
  );
  const groupId = await createKeyedGroup({ owner: ana, accepted: [carla] });
  const groupIds = [closedDmId, openDmId, groupId];
  await withPg((db) => db.query("DELETE FROM realtime.messages WHERE topic = ANY($1::text[])", [groupIds.map(topic)]));
  expect(await dmState(closedDmId)).toEqual({ closed: true, flagged: false });
  return { ana, owner, closedDmId, groupIds, openGroupIds: [openDmId, groupId].sort() };
}

describe.skipIf(!isIntegrationTestReady)("closed DM rotation flag", () => {
  it("clears a flagged money-bearing DM's flag in the decline that closes it", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const owner = await createE2eeActor(ana);
    const { groupId } = await rpcDecoded(
      owner.client,
      "get_or_create_dm",
      await dmArgs(ana, bruno.id),
      decodeMutationAck,
    );
    await Promise.all([
      owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id])),
      seedBudget("keyring.decline", bruno.id, 12),
    ]);
    await withPg((db) => db.query("UPDATE public.groups SET rotation_required_at = now() WHERE id = $1", [groupId]));
    expect(await dmState(groupId)).toEqual({ closed: false, flagged: true });

    await rpcDecoded(authenticateAs(bruno), "decline_invitation", { p_group_id: groupId }, decodeMutationAck);

    const [state, spent] = await Promise.all([dmState(groupId), budgetSpent("keyring.decline", bruno.id)]);
    expect(state).toEqual({ closed: true, flagged: false });
    expect(spent).toBe(12);
  });

  it("deletes an empty declined DM without charging the decliner", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const owner = await createE2eeActor(ana);
    const { groupId } = await rpcDecoded(
      owner.client,
      "get_or_create_dm",
      await dmArgs(ana, bruno.id),
      decodeMutationAck,
    );
    await seedBudget("keyring.decline", bruno.id, 12);
    expect(await dmState(groupId)).toEqual({ closed: false, flagged: false });

    const ack = await rpcDecoded(
      authenticateAs(bruno),
      "decline_invitation",
      { p_group_id: groupId },
      decodeMutationAck,
    );

    expect(ack).toMatchObject({ groupId, eventId: null });
    const [state, spent] = await Promise.all([dmState(groupId), budgetSpent("keyring.decline", bruno.id)]);
    expect(state).toBeUndefined();
    expect(spent).toBe(12);
  });

  it("flags the remaining member's open groups on a device revoke, but never the closed DM", async () => {
    const f = await closedDmFixture();
    const [tablet] = await Promise.all([
      signInSecondSession(f.ana),
      seedBudget("keyring.departure", f.ana.id, 12),
      seedBudget("keyring.decline", f.ana.id, 12),
    ]);
    const deviceId = actorRpcValue(await tablet.rpc("register_device", { p_label: "Tablet" }), (raw) =>
      decodeWire(DeviceIdSchema, raw),
    );

    actorRpcVoid(
      await f.owner.client.rpc("revoke_device", {
        p_device_id: deviceId,
        p_identity_public_key: randomKey(32),
        p_encryption_public_key: randomKey(32),
        p_endorsement: randomKey(64),
        p_expected_generation: f.owner.publicKey().generation,
      }),
    );

    const [flagged, topics, departure, decline] = await Promise.all([
      flaggedAmong(f.groupIds),
      keyringTopics(f.groupIds),
      budgetSpent("keyring.departure", f.ana.id),
      budgetSpent("keyring.decline", f.ana.id),
    ]);
    expect(flagged).toEqual(f.openGroupIds);
    expect(topics).toEqual(f.openGroupIds.map(topic));
    expect([departure, decline]).toEqual([12, 12]);
  });

  it("flags the deleted remaining member's open groups, but never the closed DM", async () => {
    const f = await closedDmFixture();
    if (!adminClient) throw new Error("service role key missing");

    await Promise.all([seedBudget("keyring.departure", f.ana.id, 12), seedBudget("keyring.decline", f.ana.id, 12)]);

    actorRpcVoid(await adminClient.rpc("delete_account", { p_user_id: f.ana.id }));

    const [flagged, topics, departure, decline] = await Promise.all([
      flaggedAmong(f.groupIds),
      keyringTopics(f.groupIds),
      budgetSpent("keyring.departure", f.ana.id),
      budgetSpent("keyring.decline", f.ana.id),
    ]);
    expect(flagged).toEqual(f.openGroupIds);
    expect(topics).toEqual(f.openGroupIds.map(topic));
    expect([departure, decline]).toEqual([null, null]);
  });

  it("leaves a closed DM unflagged when the service role flags it", async () => {
    const f = await closedDmFixture();

    await withPg(async (db) => {
      await db.query("BEGIN");
      await db.query("SET LOCAL ROLE service_role");
      await db.query("SELECT public.flag_group_keyring_rotation(g) FROM unnest($1::uuid[]) AS g", [f.groupIds]);
      await db.query("COMMIT");
    });

    expect(await flaggedAmong(f.groupIds)).toEqual(f.openGroupIds);
    expect(await keyringTopics(f.groupIds)).toEqual(f.openGroupIds.map(topic));
  });

  it("refuses a rotation flag written straight onto a closed DM", async () => {
    const f = await closedDmFixture();

    await expect(
      withPg((db) => db.query("UPDATE public.groups SET rotation_required_at = now() WHERE id = $1", [f.closedDmId])),
    ).rejects.toMatchObject({ code: "23514", constraint: "groups_closed_dm_unflagged" });

    expect(await dmState(f.closedDmId)).toEqual({ closed: true, flagged: false });
  });
});

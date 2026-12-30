import { describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree, fulfilled } from "@/test/e2ee-actor-assertions";
import { expenseFact, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  dmArgs,
  signInSecondSession,
  withPg,
  type KeyedDmCreateArgs,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const LOCK_GROUP_SQL = "select id from public.groups where id = $1 for update";
/** Opening a group or DM share-locks both users' rows against a concurrent block; holding them queues every opener. */
const LOCK_CONTACTS_SQL = "select id from public.users where id = any($1::uuid[]) order by id for update";

describe.skipIf(!isIntegrationTestReady)("encrypted actors racing to open groups and DMs", () => {
  const databaseUrl = process.env.SUPABASE_DB_URL ?? "";

  async function openDm(actor: E2eeActor, args: KeyedDmCreateArgs) {
    return actorRpcValue(await actor.client.rpc("get_or_create_dm", args), decodeMutationAck);
  }

  async function storedGroup(groupId: string, expenseId: string) {
    return withPg(async (db) => {
      const epochs = await db.query<{ commitment: string }>(
        "SELECT '\\x' || encode(commitment, 'hex') AS commitment FROM public.group_epochs WHERE group_id = $1 ORDER BY epoch",
        [groupId],
      );
      const versions = await db.query<{ version_no: number }>(
        "SELECT version_no FROM public.ledger_expense_versions WHERE expense_id = $1",
        [expenseId],
      );
      const events = await db.query<{ kind: string; payload: unknown }>(
        "SELECT kind::text AS kind, payload FROM public.group_events WHERE group_id = $1 ORDER BY id",
        [groupId],
      );
      return {
        commitments: epochs.rows.map(({ commitment }) => commitment),
        versions: versions.rows.map(({ version_no }) => version_no),
        events: events.rows,
      };
    });
  }

  async function storedDm(userIds: string[], groupIds: string[]) {
    return withPg(async (db) => {
      const dms = await db.query<{ id: string }>(
        `SELECT id FROM public.groups WHERE kind = 'dm'
            AND dm_user_a = least($1::uuid, $2::uuid) AND dm_user_b = greatest($1::uuid, $2::uuid)`,
        userIds,
      );
      const epochs = await db.query<{ groupId: string; epoch: number; createdBy: string; commitment: string }>(
        `SELECT group_id AS "groupId", epoch, created_by AS "createdBy", '\\x' || encode(commitment, 'hex') AS commitment
           FROM public.group_epochs WHERE group_id = ANY($1::uuid[]) ORDER BY epoch`,
        [groupIds],
      );
      const optOuts = await db.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.dm_opt_outs WHERE user_id = ANY($1::uuid[])",
        [userIds],
      );
      return { dms: dms.rows.map(({ id }) => id), epochs: epochs.rows, optOuts: optOuts.rows[0].count };
    });
  }

  async function memberStatuses(groupId: string) {
    return withPg(async (db) => {
      const members = await db.query<{ userId: string; status: string }>(
        `SELECT user_id AS "userId", status::text AS status FROM public.group_members WHERE group_id = $1`,
        [groupId],
      );
      return Object.fromEntries(members.rows.map(({ userId, status }) => [userId, status] as const));
    });
  }

  it("keeps one keyed group and one first expense under the draft ids when two clients of the owner race both steps", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [first, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await signInSecondSession(ana);
    const second = await createE2eeActor(ana);
    const groupId = crypto.randomUUID();
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const drafts = await Promise.all([0, 1].map(() => createGroupArgs(ana, "Viagem", [bruno.id], groupId)));
    const invited = { kind: "member_invited", payload: { userIds: [bruno.id] } };

    const created = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_CONTACTS_SQL,
        lockParams: [[ana.id, bruno.id]],
        queryContains: ["create_group"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled(
          [first, second].map(async (client, index) =>
            actorRpcValue(await client.client.rpc("create_group", drafts[index]), decodeMutationAck),
          ),
        ),
    );

    expect(created.contention.observed).toBe(true);
    expect(created.result.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const winner = created.result[0].status === "fulfilled" ? 0 : 1;
    expect(created.result[1 - winner]).toMatchObject({ status: "rejected", reason: { code: "invalid_argument" } });
    expect(await storedGroup(groupId, meal.expenseId)).toEqual({
      commitments: [drafts[winner].p_commitment],
      versions: [],
      events: [invited],
    });
    expect(await memberStatuses(groupId)).toEqual({ [ana.id]: "accepted", [bruno.id]: "invited" });

    const attempts = await Promise.all([first.prepareExpense(meal), second.prepareExpense(meal)]);
    const appended = await forceLockContentionRace(
      databaseUrl,
      { lockSql: LOCK_GROUP_SQL, lockParams: [groupId], queryContains: ["append_expense_version"], expectedRacers: 2 },
      () => Promise.allSettled(attempts.map((attempt) => attempt.send())),
    );

    expect(appended.contention.observed).toBe(true);
    const acks = appended.result.map(fulfilled);
    for (const ack of acks)
      expect(ack).toMatchObject({ expenseId: meal.expenseId, versionNo: 1, ledgerVersion: acks[0].ledgerVersion });
    expect(acks.filter(({ eventId }) => eventId === null)).toHaveLength(1);
    expect(await storedGroup(groupId, meal.expenseId)).toEqual({
      commitments: [drafts[winner].p_commitment],
      versions: [1],
      events: [invited, { kind: "expense_created", payload: {} }],
    });
    await acceptInvitation(bruno, groupId);
    await expectActorsAgree([first, second, peer], groupId, [expenseFact(meal)]);
  });

  it("opens one DM with the creating side's epoch when both sides open it at once, and the other side adopts that key", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [left, right] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const [leftArgs, rightArgs] = await Promise.all([dmArgs(ana, bruno.id), dmArgs(bruno, ana.id)]);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_CONTACTS_SQL,
        lockParams: [[ana.id, bruno.id]],
        queryContains: ["get_or_create_dm"],
        expectedRacers: 2,
      },
      () => Promise.allSettled([openDm(left, leftArgs), openDm(right, rightArgs)]),
    );

    expect(contention.observed).toBe(true);
    const [leftOpen, rightOpen] = result.map(fulfilled);
    expect([leftOpen.created, rightOpen.created].sort()).toEqual([false, true]);
    const [creator, creatorArgs, other, otherArgs] = leftOpen.created
      ? [left, leftArgs, right, rightArgs]
      : [right, rightArgs, left, leftArgs];
    const dmId = creatorArgs.p_group_id;
    expect([leftOpen.groupId, rightOpen.groupId]).toEqual([dmId, dmId]);
    expect(await storedDm([ana.id, bruno.id], [dmId, otherArgs.p_group_id])).toEqual({
      dms: [dmId],
      epochs: [{ groupId: dmId, epoch: 1, createdBy: creator.userId, commitment: creatorArgs.p_commitment }],
      optOuts: 0,
    });
    expect(await memberStatuses(dmId)).toEqual({ [creator.userId]: "accepted", [other.userId]: "invited" });
    const meal = lunchExpense(dmId, [creator.userId, other.userId]);
    await creator.createExpense(meal);
    await expectActorsAgree([creator, other], dmId, [expenseFact(meal)]);
  });

  it("refuses the opener with member_excluded when the decline of an empty DM deletes it while the reopen waits", async () => {
    const [inviter, decliner] = await createTestUsers(2);
    const [opener, invitee] = await Promise.all([createE2eeActor(inviter), createE2eeActor(decliner)]);
    const dm = await openDm(opener, await dmArgs(inviter, decliner.id));
    expect(dm.created).toBe(true);
    const reopen = await dmArgs(inviter, decliner.id);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [dm.groupId],
        queryContains: ["decline_invitation", "get_or_create_dm"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "decline_invitation",
          first: async () => actorRpcVoid(await invitee.client.rpc("decline_invitation", { p_group_id: dm.groupId })),
          second: () => openDm(opener, reopen),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "member_excluded" } });
    expect(await storedDm([inviter.id, decliner.id], [dm.groupId, reopen.p_group_id])).toEqual({
      dms: [],
      epochs: [],
      optOuts: 1,
    });
    for (const actor of [opener, invitee]) {
      await expect(actor.sync(dm.groupId)).rejects.toMatchObject({ code: "not_a_member" });
    }
  });
});

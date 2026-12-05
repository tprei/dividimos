import { describe, it, expect, beforeAll } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { decodeInviteLink, decodeMutationAck } from "@/lib/ledger/decode";
import { deniedFixtureProbe, invokeFixtureMessage, openFixtureMessage, readFixtureBootstrap, readFixtureMetadata, sendFixtureMessage } from "@/test/chat-fixture";
import type { Database } from "@/types/database";
import { createKeyedGroup, expenseFact, lunchExpense, lunchExpenseWithGuest, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import {
  createTestUsers,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  acceptInvitation,
  dmArgs,
  inviteArgs,
  rpcDecoded,
  withPg,
  expectMembershipDenied as expectDenied,
  expectRpcError,
  type TestUser,
} from "@/test/integration-helpers";

interface MutationAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

interface DmAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
  created: boolean;
}

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as {
    data: T | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`RPC ${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function expectError(
  call: PromiseLike<{ error: { message: string } | null }>,
): Promise<string> {
  return expectRpcError(Promise.resolve(call));
}

type Client = SupabaseClient<Database>;

function metadata(client: Client, groupId: string) {
  return readFixtureMetadata(client, groupId);
}

function portfolio(client: Client) {
  return readFixtureBootstrap(client);
}

async function keyedLink(owner: TestUser, groupId: string, maxUses?: number) {
  const { args, linkKey } = await inviteLinkArgs(await createE2eeActor(owner), groupId, { maxUses });
  const link = await rpcDecoded(authenticateAs(owner), "create_invite_link", args, decodeInviteLink);
  return { ...link, linkKey };
}

describe.skipIf(!isIntegrationTestReady)(
  "Phase 1 ledger group RPCs integration tests",
  () => {
    let u1: TestUser;
    let u2: TestUser;
    let u3: TestUser;
    let u4: TestUser;
    let u5: TestUser;
    let u7: TestUser;

    let c1: Client;
    let c2: Client;
    let c3: Client;
    let c7: Client;

    beforeAll(async () => {
      const users = await createTestUsers(7);
      [u1, u2, u3, u4, u5, , u7] = users;

      c1 = authenticateAs(u1);
      c2 = authenticateAs(u2);
      c3 = authenticateAs(u3);
      c7 = authenticateAs(u7);

    });

    describe("group creation, invitation, and membership lifecycle", () => {
      it("fails with user_not_found when creating group with a nonexistent user id", async () => {
        const fakeUserId = crypto.randomUUID();
        const args = await createGroupArgs(u1, "Invalid Member Group", [fakeUserId]);
        await expectDenied(() => c1.rpc("create_group", args), "user_not_found", args.p_group_id);
      });

      it("fails with invalid_argument above 50 member ids and leaves no group behind", async () => {
        const before = await withPg((pg) =>
          pg.query("select count(*)::int as n from groups where creator_id = $1", [u1.id]),
        );
        const args = await createGroupArgs(u1, "Grupo Cheio", Array.from({ length: 51 }, () => crypto.randomUUID()));
        await expectDenied(() => c1.rpc("create_group", args), "invalid_argument", args.p_group_id);
        const after = await withPg((pg) =>
          pg.query("select count(*)::int as n from groups where creator_id = $1", [u1.id]),
        );
        expect(after.rows[0].n).toBe(before.rows[0].n);
      });

      it("accepts a 50-member invite list", async () => {
        const members = await createTestUsers(50);
        const ack = await rpcDecoded(c1, "create_group",
          await createGroupArgs(u1, "Grupo Cinquenta", members.map(({ id }) => id)), decodeMutationAck);
        const snap = await metadata(c1, ack.groupId);
        expect(snap.members).toHaveLength(51);
        expect(snap.members.filter((member) => member.status === "invited")).toHaveLength(50);
      });

      it("handles creation with invitees, bootstrap status, accept, decline, re-accept, and invite by member", async () => {
        const createData = await rpcDecoded(c1, "create_group",
          await createGroupArgs(u1, "Projeto Viagem", [u2.id, u3.id]), decodeMutationAck);
        const groupId = createData.groupId;
        expect(groupId).toBeDefined();
        expect(createData.ledgerVersion).toBeDefined();
        expect(createData.eventId).not.toBeNull();

        const snap1 = await metadata(c1, groupId);
        expect(snap1.members).toHaveLength(3);

        const m1 = snap1.members.find((m) => m.userId === u1.id);
        const m2 = snap1.members.find((m) => m.userId === u2.id);
        const m3 = snap1.members.find((m) => m.userId === u3.id);

        expect(m1?.status).toBe("accepted");
        expect(typeof m1?.acceptedAt).toBe("string");
        expect(m2?.status).toBe("invited");
        expect(m2?.acceptedAt).toBeNull();
        expect(m2?.invitedBy).toBe(u1.id);
        expect(m3?.status).toBe("invited");
        expect(m3?.acceptedAt).toBeNull();
        expect(m3?.invitedBy).toBe(u1.id);

        const boot2 = await portfolio(c2);
        const bootGroup2 = boot2.groups.find((g) => g.group.id === groupId);
        expect(bootGroup2).toBeDefined();
        const bootMember2 = bootGroup2?.members.find((m) => m.userId === u2.id);
        expect(bootMember2?.status).toBe("invited");

        const acceptAck = await rpcDecoded(c2, "accept_invitation", { p_group_id: groupId }, decodeMutationAck);
        expect(acceptAck.groupId).toBe(groupId);

        const snapAfterAccept = await metadata(c1, groupId);
        const m2AfterAccept = snapAfterAccept.members.find(
          (m) => m.userId === u2.id,
        );
        expect(m2AfterAccept?.status).toBe("accepted");
        expect(typeof m2AfterAccept?.acceptedAt).toBe("string");

        const declineAck = await rpcDecoded(c3, "decline_invitation", { p_group_id: groupId }, decodeMutationAck);
        expect(declineAck.groupId).toBe(groupId);

        const snapAfterDecline = await metadata(c1, groupId);
        expect(
          snapAfterDecline.members.some((m) => m.userId === u3.id),
        ).toBe(false);

        await expectDenied(() => c3.rpc("accept_invitation", { p_group_id: groupId }), "not_invited", groupId);

        const inviteData = await rpcDecoded(c2, "invite_member", await inviteArgs(u2, groupId, u4.id), decodeMutationAck);
        expect(inviteData.groupId).toBe(groupId);

        const snapAfterInvite = await metadata(c1, groupId);
        const m4 = snapAfterInvite.members.find((m) => m.userId === u4.id);
        expect(m4?.status).toBe("invited");
        expect(m4?.invitedBy).toBe(u2.id);

        const reInviteData = await rpcDecoded(c2, "invite_member", await inviteArgs(u2, groupId, u4.id), decodeMutationAck);
        expect(reInviteData.groupId).toBe(groupId);
        expect(reInviteData.eventId).toBeNull();

        const already = await inviteArgs(u1, groupId, u2.id);
        await expectDenied(() => c1.rpc("invite_member", already), "already_member", groupId);
      });
    });

    describe("non-onboarded user references", () => {
      it("treats a non-onboarded id exactly like an unknown id", async () => {
        const [pending] = await createTestUsers(1, { onboarded: false });
        const randomId = crypto.randomUUID();

        const groupId = await createKeyedGroup({ owner: u1, name: "Grupo Referencias", accepted: [] });
        for (const userId of [pending.id, randomId]) {
          const create = await createGroupArgs(u1, "Grupo Pendente", [userId]);
          await expectDenied(() => c1.rpc("create_group", create), "user_not_found", create.p_group_id);
          const invite = await inviteArgs(u1, groupId, userId);
          await expectDenied(() => c1.rpc("invite_member", invite), "user_not_found", groupId);
          const dm = await dmArgs(u1, userId);
          await expectDenied(() => c1.rpc("get_or_create_dm", dm), "user_not_found", dm.p_group_id);
        }

        const leftovers = await withPg((pg) =>
          pg.query(
            `select count(*)::int as n from groups g
             full join group_members m on m.group_id = g.id and m.user_id = $1
             where m.user_id = $1 or (g.kind = 'dm' and $1 in (g.dm_user_a, g.dm_user_b))`,
            [pending.id],
          ),
        );
        expect(leftovers.rows[0].n).toBe(0);
      });

      it("refuses a keyed create for a non-onboarded member id and leaves no group", async () => {
        const [pending] = await createTestUsers(1, { onboarded: false });
        const before = await withPg((pg) =>
          pg.query(
            "select count(*)::int as n from groups where creator_id = $1",
            [u1.id],
          ),
        );

        const create = await createGroupArgs(u1, "Grupo Pendente", [pending.id]);
        await expectDenied(() => c1.rpc("create_group", create), "user_not_found", create.p_group_id);

        const after = await withPg((pg) =>
          pg.query(
            "select count(*)::int as n from groups where creator_id = $1",
            [u1.id],
          ),
        );
        expect(after.rows[0].n).toBe(before.rows[0].n);
      });

      it("still invites and messages onboarded users", async () => {
        const [fresh] = await createTestUsers(1);
        const group = await rpcDecoded(c1, "create_group",
          await createGroupArgs(u1, "Grupo Onboarded", [fresh.id]), decodeMutationAck);
        const snap = await metadata(c1, group.groupId);
        expect(
          snap.members.find((member) => member.userId === fresh.id)?.status,
        ).toBe("invited");

        const dm = await rpcDecoded(c1, "get_or_create_dm", await dmArgs(u1, fresh.id), decodeMutationAck);
        expect(dm.created).toBe(true);
      });
    });

    describe("leave_group, remove_member, and delete_group", () => {
      it("enforces not_creator on remove_member", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Removal Group" });
        const err = await expectError(
          c2.rpc("remove_member", {
            p_group_id: groupId,
            p_user_id: u1.id,
          }),
        );
        expect(err).toBe("not_creator");
      });

      it("lets a debtor leave structurally while the creditor's fold keeps the debt frozen", async () => {
        const [creditor, debtor] = await createTestUsers(2);
        const groupId = await createKeyedGroup({ owner: creditor, accepted: [debtor], name: "Leave Group" });
        const author = await createE2eeActor(creditor);
        const leaver = await createE2eeActor(debtor);
        const expense = lunchExpense(groupId, [creditor.id, debtor.id]);
        await author.createExpense(expense);
        await expectActorsAgree([author, leaver], groupId, [expenseFact(expense)]);

        const leaveAck = await rpcDecoded(leaver.client, "leave_group", { p_group_id: groupId }, decodeMutationAck);
        expect(leaveAck.groupId).toBe(groupId);

        const frozen = await expectActorsAgree([author], groupId, [expenseFact(expense)]);
        expect(frozen.balances).toContainEqual({ kind: "user", participantId: debtor.id, netCents: -800 });
        expect((await author.sync(groupId)).lastSeq).toBe(leaveAck.ledgerVersion);
        await expect(leaver.sync(groupId)).rejects.toMatchObject({ code: "not_a_member" });
        const wraps = await withPg((pg) => pg.query(
          "select 1 from public.keyring_wraps where group_id = $1 and recipient_id = $2", [groupId, debtor.id],
        ));
        expect(wraps.rowCount).toBe(0);
        expect((await portfolio(leaver.client)).groups.some((meta) => meta.group.id === groupId)).toBe(false);
      });

      it("never lets the creator destroy a shared group's financial history", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Delete Group" });
        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id, u2.id], [300, 300]));

        const deleteErr = await expectError(
          c1.rpc("delete_group", { p_group_id: groupId }),
        );
        expect(deleteErr).toBe("group_has_history");

        await (await createE2eeActor(u2)).recordSettlement(
          payment({ groupId, fromId: u2.id, toUserId: u1.id, amountCents: 300 }),
        );

        const settledErr = await expectError(
          c1.rpc("delete_group", { p_group_id: groupId }),
        );
        expect(settledErr).toBe("group_has_history");

        const bootMember = await portfolio(c2);
        expect(
          bootMember.groups.find((g) => g.group.id === groupId),
        ).toBeDefined();
      });

      it("deletes a solo group the creator never shared", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], name: "Solo Group" });

        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id], [600]));

        const deleteAck = await rpc<{ groupId: string }>(c1, "delete_group", {
          p_group_id: groupId,
        });
        expect(deleteAck.groupId).toBe(groupId);

        const bootCreator = await portfolio(c1);
        expect(
          bootCreator.groups.find((g) => g.group.id === groupId),
        ).toBeUndefined();
      });

      it("deletes an unshared solo group that owes a guest", async () => {
        const [alice] = await createTestUsers(1);
        const groupId = await createKeyedGroup({ owner: alice, accepted: [], name: "Solo com convidado" });
        const aliceActor = await createE2eeActor(alice);

        const guestId = crypto.randomUUID();
        await aliceActor.createExpense(lunchExpenseWithGuest({ groupId, payerId: alice.id, guestId }));
        await expectActorsAgree([aliceActor], groupId);

        const ack = await rpc<{ groupId: string }>(aliceActor.client, "delete_group", {
          p_group_id: groupId,
        });
        expect(ack.groupId).toBe(groupId);

        const { rows } = await withPg(async (pg) =>
          pg.query<{ count: string }>(
            "select count(*)::text as count from public.groups where id = $1",
            [groupId],
          ),
        );
        expect(rows[0]?.count).toBe("0");
      });

      it("requires current accepted membership for remove_member and delete_group after creator leaves", async () => {
        const [owner, peer] = await createTestUsers(2);
        const cOwner = authenticateAs(owner);

        const groupId = await createKeyedGroup({ owner, accepted: [peer], name: "Abandoned Group" });

        const leaveAck = await rpc<{ groupId: string }>(cOwner, "leave_group", {
          p_group_id: groupId,
        });
        expect(leaveAck.groupId).toBe(groupId);

        const removeErr = await expectError(
          cOwner.rpc("remove_member", {
            p_group_id: groupId,
            p_user_id: peer.id,
          }),
        );
        expect(removeErr).toBe("not_a_member");

        const deleteErr = await expectError(
          cOwner.rpc("delete_group", {
            p_group_id: groupId,
          }),
        );
        expect(deleteErr).toBe("not_a_member");
      });
    });

    describe("shared financial history latch", () => {
      const latchOf = (groupId: string) =>
        withPg(async (pg) => {
          const { rows } = await pg.query<{ shared: boolean | null }>(
            "select (financial_history_shared_at is not null) as shared " +
              "from public.groups where id = $1",
            [groupId],
          );
          return rows[0]?.shared ?? null;
        });

      const clearLatch = (groupId: string) =>
        withPg(async (pg) => {
          await pg.query(
            "update public.groups set financial_history_shared_at = null where id = $1",
            [groupId],
          );
        });

      const zeroNetExpense = (groupId: string, a: string, b: string, cents: number) => {
        const input = splitExpense(groupId, [a, b], [cents / 2, cents / 2]);
        return {
          ...input,
          payload: {
            ...input.payload,
            payers: [
              { participantIndex: 0, amountCents: cents / 2 },
              { participantIndex: 1, amountCents: cents / 2 },
            ],
          },
        };
      };

      it("keeps the creator from destroying history a departed member once shared", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Latch Anchor" });
        const author = await createE2eeActor(u1);
        const expense = zeroNetExpense(groupId, u1.id, u2.id, 1000);
        await author.createExpense(expense);

        const leaveAck = await rpc<MutationAck>(c2, "leave_group", {
          p_group_id: groupId,
        });
        expect(leaveAck.groupId).toBe(groupId);

        const deleteErr = await expectError(
          c1.rpc("delete_group", { p_group_id: groupId }),
        );
        expect(deleteErr).toBe("group_has_history");

        await expect(await latchOf(groupId)).toBe(true);
        await expectActorsAgree([author], groupId, [expenseFact(expense)]);
      });

      it("sets the latch when an expense lands in a group with two accepted members", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Latch Pair" });
        await (await createE2eeActor(u1)).createExpense(zeroNetExpense(groupId, u1.id, u2.id, 1000));
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a solo creation names an invited user", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], invited: [u2], name: "Latch Solo Named" });
        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id, u2.id], [500, 500]));
        expect(await latchOf(groupId)).toBe(true);
      });

      it("does not latch a pending invitee beside solo facts that don't name them", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], invited: [u2], name: "Pending Invitee Solo Facts" });
        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id], [1000]));
        expect(await latchOf(groupId)).toBe(false);
      });

      it("sets the latch when an edit names a newly invited user", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], name: "Latch Edit Named" });
        const author = await createE2eeActor(u1);
        const expense = splitExpense(groupId, [u1.id], [1000]);
        const created = await author.createExpense(expense);
        expect(await latchOf(groupId)).toBe(false);

        await rpc<MutationAck>(c1, "invite_member", await inviteArgs(u1, groupId, u2.id));
        const edited = splitExpense(groupId, [u1.id, u2.id], [500, 500]);
        await author.editExpense({
          expenseId: expense.expenseId,
          groupId,
          expectedVersionNo: created.versionNo,
          header: { ...edited.header, title: "Latch Edit Named", occurredOn: new Date().toISOString().slice(0, 10) },
          payload: edited.payload,
        });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a restore reactivates facts shared with the group", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], name: "Latch Restore" });
        const author = await createE2eeActor(u1);
        const expense = splitExpense(groupId, [u1.id], [1000]);
        await author.createExpense(expense);
        await author.deleteExpense({ expenseId: expense.expenseId, groupId });
        await rpc<MutationAck>(c1, "invite_member", await inviteArgs(u1, groupId, u2.id));
        await acceptInvitation(u2, groupId);
        await clearLatch(groupId);

        await author.restoreExpense({ expenseId: expense.expenseId, groupId });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when an acceptance joins a group that already holds encrypted facts", async () => {
        const [owner, joiner] = await createTestUsers(2);
        const groupId = await createKeyedGroup({ owner, accepted: [], name: "Latch Accept Facts" });
        await (await createE2eeActor(owner)).createExpense(lunchExpense(groupId, [owner.id]));
        expect(await latchOf(groupId)).toBe(false);

        await rpcDecoded(authenticateAs(owner), "invite_member", await inviteArgs(owner, groupId, joiner.id),
          decodeMutationAck);
        await acceptInvitation(joiner, groupId);
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a link join lands on a group that already holds encrypted facts", async () => {
        const [owner, joiner] = await createTestUsers(2);
        const groupId = await createKeyedGroup({ owner, accepted: [], name: "Latch Link Facts" });
        await (await createE2eeActor(owner)).createExpense(lunchExpense(groupId, [owner.id]));
        expect(await latchOf(groupId)).toBe(false);

        await (await createE2eeActor(joiner)).joinViaLink(await keyedLink(owner, groupId));
        expect(await latchOf(groupId)).toBe(true);
      });

      it("leaves the latch alone when a join lands on a group without encrypted facts", async () => {
        const [owner, joiner] = await createTestUsers(2);
        const groupId = await createKeyedGroup({ owner, accepted: [], name: "Latch Empty Join" });

        await (await createE2eeActor(joiner)).joinViaLink(await keyedLink(owner, groupId));
        expect(await latchOf(groupId)).toBe(false);
      });

      it("sets the latch when a guest claim grants membership for an existing expense", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], name: "Latch Guest Claim" });
        const ownerActor = await createE2eeActor(u1);
        const guestId = crypto.randomUUID();
        const created = await ownerActor.createExpense(
          splitExpense(groupId, [u1.id, { guestId, displayName: "Cobrador" }], [500, 500]),
        );
        await clearLatch(groupId);
        expect(await latchOf(groupId)).toBe(false);

        const credential = await (
          await prepareActorClaim(ownerActor, {
            groupId,
            guestId,
            versionNo: created.versionNo,
            epoch: 1,
            preview: { displayName: "Cobrador", expenseTitle: "Almoço", shareCents: 500 },
          })
        ).send();
        await (await createE2eeActor(u5)).claimGuest(credential);
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a settlement is recorded", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Latch Settlement" });
        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id, u2.id], [500, 500]));
        await clearLatch(groupId);

        await (await createE2eeActor(u2)).recordSettlement(
          payment({ groupId, fromId: u2.id, toUserId: u1.id, amountCents: 500 }),
        );
        expect(await latchOf(groupId)).toBe(true);
      });

      it("does not set the latch for an empty group holding only an invitation", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], invited: [u2], name: "Latch Empty Invite" });
        expect(await latchOf(groupId)).toBe(false);

        await acceptInvitation(u2, groupId);
        expect(await latchOf(groupId)).toBe(false);
      });

      it("does not set the latch for a zero-net solo expense and still deletes the group", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], name: "Latch Solo Zero" });
        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id], [600]));
        expect(await latchOf(groupId)).toBe(false);

        const deleteAck = await rpc<{ groupId: string }>(c1, "delete_group", {
          p_group_id: groupId,
        });
        expect(deleteAck.groupId).toBe(groupId);
      });

      describe("deletion matrix", () => {
        it("refuses with group_has_history even while balances are open", async () => {
          const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Latch Matrix Debt" });
          await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id, u2.id], [500, 500]));
          expect(await latchOf(groupId)).toBe(true);

          const err = await expectError(
            c1.rpc("delete_group", { p_group_id: groupId }),
          );
          expect(err).toBe("group_has_history");
        });

        it("denies with group_has_history when only the latch applies", async () => {
          const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Latch Matrix Latch" });
          await (await createE2eeActor(u1)).createExpense(zeroNetExpense(groupId, u1.id, u2.id, 1000));
          await rpc<MutationAck>(c2, "leave_group", { p_group_id: groupId });

          const err = await expectError(
            c1.rpc("delete_group", { p_group_id: groupId }),
          );
          expect(err).toBe("group_has_history");
        });

        it("still deletes a membered group with no facts and no latch", async () => {
          const groupId = await createKeyedGroup({ owner: u1, accepted: [u2], name: "Latch Matrix Empty" });
          expect(await latchOf(groupId)).toBe(false);

          const ack = await rpc<{ groupId: string }>(c1, "delete_group", {
            p_group_id: groupId,
          });
          expect(ack.groupId).toBe(groupId);
        });
      });

      it("does not latch an invitation that ended before any sharing", async () => {
        const groupId = await createKeyedGroup({ owner: u1, accepted: [], invited: [u2], name: "Declined Before Sharing" });
        await (await createE2eeActor(u1)).createExpense(splitExpense(groupId, [u1.id], [1000]));
        await rpc<MutationAck>(c2, "decline_invitation", { p_group_id: groupId });
        expect(await latchOf(groupId)).toBe(false);

        const ack = await rpc<{ groupId: string }>(c1, "delete_group", {
          p_group_id: groupId,
        });
        expect(ack.groupId).toBe(groupId);
      });
    });

    describe("direct messages (DM)", () => {
      it("prevents self-DM with invalid_argument", async () => {
        const args = await dmArgs(u1, u1.id);
        await expectDenied(() => c1.rpc("get_or_create_dm", args), "invalid_argument", args.p_group_id);
      });

      it("creates DM idempotently with canonical user ordering, kind dm, no profile, and blocks leave_group", async () => {
        const dm1 = await rpcDecoded(c1, "get_or_create_dm", await dmArgs(u1, u2.id), decodeMutationAck);
        expect(dm1.created).toBe(true);
        expect(dm1.groupId).toBeDefined();

        const dm2 = await rpcDecoded(c2, "get_or_create_dm", await dmArgs(u2, u1.id), decodeMutationAck);
        expect(dm2.groupId).toBe(dm1.groupId);
        expect(dm2.created).toBe(false);

        const snap = await metadata(c1, dm1.groupId);
        expect(snap.group.kind).toBe("dm");
        expect(snap.profile).toBeNull();
        const { dmUserA, dmUserB } = snap.group;
        expect(dmUserA !== null && dmUserB !== null && dmUserA < dmUserB).toBe(true);

        await expectDenied(() => c1.rpc("leave_group", { p_group_id: dm1.groupId }), "cannot_leave_dm", dm1.groupId);
      });

      it("rejects third-user invitation into an accepted DM with invalid_operation", async () => {
        const [alice, bob, carol] = await createTestUsers(3);
        const cAlice = authenticateAs(alice);

        const dm = await rpcDecoded(cAlice, "get_or_create_dm", await dmArgs(alice, bob.id), decodeMutationAck);
        await acceptInvitation(bob, dm.groupId);

        const invite = await inviteArgs(alice, dm.groupId, carol.id);
        await expectDenied(() => cAlice.rpc("invite_member", invite), "invalid_operation", dm.groupId);
      });

      it("rejects invite link operations and join_via_link on a DM with invalid_operation", async () => {
        const [alice, bob, carol] = await createTestUsers(3);
        const cAlice = authenticateAs(alice);
        const cCarol = authenticateAs(carol);

        const dm = await rpcDecoded(cAlice, "get_or_create_dm", await dmArgs(alice, bob.id), decodeMutationAck);
        const { args } = await inviteLinkArgs(await createE2eeActor(alice), dm.groupId);
        await expectDenied(() => cAlice.rpc("create_invite_link", args), "invalid_operation", dm.groupId);

        const token = "test_dm_link_" + crypto.randomUUID().replace(/-/g, "");
        await withPg(async (pg) => {
          await pg.query(
            `INSERT INTO public.group_invite_links (
               group_id, token, created_by, is_active, sealed_keyring,
               profile_preview_ct, profile_preview_epoch, profile_preview_revision
             ) VALUES ($1, $2, $3, true, $4, $5, $6, $7)`,
            [
              dm.groupId, token, alice.id, args.p_sealed_keyring,
              args.p_profile_preview_ct, args.p_profile_epoch, args.p_profile_revision,
            ],
          );
        });

        await expectDenied(() => cCarol.rpc("join_via_link", { p_token: token }), "invalid_operation", dm.groupId);
      });

      it("repairs noncanonical DM members by deleting them while preserving canonical members and history", async () => {
        const [alice, bob, carol] = await createTestUsers(3);
        const cAlice = authenticateAs(alice);

        const dm = await rpcDecoded(cAlice, "get_or_create_dm", await dmArgs(alice, bob.id), decodeMutationAck);
        await acceptInvitation(bob, dm.groupId);

        await withPg(async (pg) => {
          await pg.query(
            `INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
             VALUES ($1, $2, 'accepted', now())`,
            [dm.groupId, carol.id],
          );
        });

        const beforeSnap = await metadata(cAlice, dm.groupId);
        expect(beforeSnap.members.map((m) => m.userId)).toContain(carol.id);

        await withPg(async (pg) => {
          await pg.query(
            `DELETE FROM public.group_members gm
             USING public.groups g
             WHERE gm.group_id = g.id
               AND g.kind = 'dm'
               AND gm.user_id IS DISTINCT FROM g.dm_user_a
               AND gm.user_id IS DISTINCT FROM g.dm_user_b`,
          );
        });

        const afterSnap = await metadata(cAlice, dm.groupId);
        const memberIds = afterSnap.members.map((m) => m.userId);
        expect(memberIds).not.toContain(carol.id);
        expect(memberIds).toContain(alice.id);
        expect(memberIds).toContain(bob.id);
        expect(afterSnap.members.every((m) => m.status === "accepted")).toBe(true);
      });
    });

    describe("DM consent flow", () => {
      it("creates a pending DM: actor accepted, counterparty invited with invited_by and null accepted_at", async () => {
        const dm = await rpcDecoded(c2, "get_or_create_dm", await dmArgs(u2, u3.id), decodeMutationAck);
        expect(dm.created).toBe(true);
        expect(dm.eventId).not.toBeNull();

        const snap = await metadata(c2, dm.groupId);
        const initiator = snap.members.find((m) => m.userId === u2.id);
        const counterparty = snap.members.find((m) => m.userId === u3.id);
        expect(initiator?.status).toBe("accepted");
        expect(typeof initiator?.acceptedAt).toBe("string");
        expect(counterparty?.status).toBe("invited");
        expect(counterparty?.acceptedAt).toBeNull();
        expect(counterparty?.invitedBy).toBe(u2.id);
      });

      it("accepts an expense naming the invited counterparty", async () => {
        const [initiator, invitee] = await createTestUsers(2);
        const initiatorClient = authenticateAs(initiator);
        const dm = await rpc<DmAck>(initiatorClient, "get_or_create_dm", await dmArgs(initiator, invitee.id));
        const initiatorActor = await createE2eeActor(initiator);
        const ack = await initiatorActor.createExpense(
          splitExpense(dm.groupId, [initiator.id, invitee.id], [500, 500]),
        );
        expect(ack.expenseId).toBeTruthy();

        const projection = await expectActorsAgree([initiatorActor], dm.groupId);
        expect(projection.balances).toContainEqual({ kind: "user", participantId: invitee.id, netCents: -500 });
      });

      it("blocks append_settlement toward the invited counterparty with counterparty_not_member", async () => {
        const [initiator, invitee] = await createTestUsers(2);
        const client = authenticateAs(initiator);
        const dm = await rpc<DmAck>(client, "get_or_create_dm", await dmArgs(initiator, invitee.id));
        const { args } = await (await createE2eeActor(initiator)).prepareSettlement(
          payment({ groupId: dm.groupId, fromId: initiator.id, toUserId: invitee.id, amountCents: 100 }),
        );
        const err = await expectError(client.rpc("append_settlement", args));
        expect(err).toBe("counterparty_not_member");
      });

      it("lets the initiator chat but rejects messages from the invited counterparty", async () => {
        const dm = await rpcDecoded(c2, "get_or_create_dm", await dmArgs(u2, u3.id), decodeMutationAck);

        const message = await sendFixtureMessage(u2, { groupId: dm.groupId, text: "Oi! Vamos dividir o almoço?" });
        expect((await openFixtureMessage(u2, message)).content).toBe("Oi! Vamos dividir o almoço?");

        const denied = await deniedFixtureProbe(u3, dm.groupId);
        await expectDenied(() => invokeFixtureMessage(c3, denied), "not_a_member", dm.groupId);
      });

      it("prunes the invited viewer's snapshot to self plus inviter with no money, expenses, or last message", async () => {
        const [initiator, invitee] = await createTestUsers(2);
        const initiatorClient = authenticateAs(initiator);
        const inviteeClient = authenticateAs(invitee);
        const dm = await rpcDecoded(initiatorClient, "get_or_create_dm", await dmArgs(initiator, invitee.id),
          decodeMutationAck);
        await sendFixtureMessage(initiator, { groupId: dm.groupId, text: "Vamos dividir o almoço?" });

        const snap = await metadata(inviteeClient, dm.groupId);
        expect(snap.members).toHaveLength(2);
        expect(snap.members.find((m) => m.userId === invitee.id)?.invitedBy).toBe(initiator.id);
        expect(snap).toMatchObject({
          group: { ledgerVersion: 0 }, lastEventId: 0, lastMessage: null,
          lastActivityAt: null, financialHistorySharedAt: null,
        });
      });

      it("keeps shared expense balances correct once the counterparty accepts", async () => {
        const [initiator, invitee] = await createTestUsers(2);
        const initiatorActor = await createE2eeActor(initiator);
        const inviteeActor = await createE2eeActor(invitee);
        const dm = await rpcDecoded(
          authenticateAs(initiator),
          "get_or_create_dm",
          await dmArgs(initiator, invitee.id),
          decodeMutationAck,
        );

        const acceptAck = await rpc<MutationAck>(authenticateAs(invitee), "accept_invitation", {
          p_group_id: dm.groupId,
        });
        expect(acceptAck.groupId).toBe(dm.groupId);

        const expense = splitExpense(dm.groupId, [initiator.id, invitee.id], [500, 500]);
        await initiatorActor.createExpense(expense);

        const projection = await expectActorsAgree([initiatorActor, inviteeActor], dm.groupId, [
          expenseFact(expense),
        ]);
        expect(Object.fromEntries(projection.balances.map((row) => [row.participantId, row.netCents]))).toEqual({
          [initiator.id]: 500,
          [invitee.id]: -500,
        });
      });

      it("removes the whole DM group when the invitation is declined, blocks the inviter's re-invite, and lets the decliner reach out", async () => {
        const [inviter, invitee] = await createTestUsers(2);
        const inviterClient = authenticateAs(inviter);
        const inviteeClient = authenticateAs(invitee);

        const dm = await rpcDecoded(inviterClient, "get_or_create_dm", await dmArgs(inviter, invitee.id), decodeMutationAck);
        expect(dm.created).toBe(true);

        const declineAck = await rpc<MutationAck>(inviteeClient, "decline_invitation", {
          p_group_id: dm.groupId,
        });
        expect(declineAck.groupId).toBe(dm.groupId);

        const optOut = await withPg(async (pg) =>
          pg.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM public.dm_opt_outs WHERE user_id = $1 AND other_user_id = $2",
            [invitee.id, inviter.id],
          ),
        );
        expect(optOut.rows[0]?.count).toBe(1);

        await expectDenied(() => inviterClient.rpc("get_group_ledger_metadata", { p_group_id: dm.groupId, p_chat_version: 1 }),
          "not_a_member", dm.groupId);

        const countPairState = () =>
          withPg(async (pg) => {
            const members = await pg.query<{ count: number }>(
              "SELECT count(*)::int AS count FROM public.group_members m JOIN public.groups g ON g.id = m.group_id WHERE g.kind = 'dm' AND g.dm_user_a = LEAST($1::uuid, $2::uuid) AND g.dm_user_b = GREATEST($1::uuid, $2::uuid)",
              [inviter.id, invitee.id],
            );
            const invites = await pg.query<{ count: number }>(
              "SELECT count(*)::int AS count FROM public.group_events WHERE kind = 'member_invited' AND subject_user_id = $1",
              [invitee.id],
            );
            return { members: members.rows[0]?.count, invites: invites.rows[0]?.count };
          });

        const pairBefore = await countPairState();
        expect(pairBefore.members).toBe(0);
        expect(pairBefore.invites).toBe(0);

        const retry = await dmArgs(inviter, invitee.id);
        await expectDenied(() => inviterClient.rpc("get_or_create_dm", retry), "member_excluded", retry.p_group_id);

        const pairAfter = await countPairState();
        expect(pairAfter.members).toBe(pairBefore.members);
        expect(pairAfter.invites).toBe(pairBefore.invites);

        const fresh = await rpcDecoded(inviteeClient, "get_or_create_dm", await dmArgs(invitee, inviter.id), decodeMutationAck);
        expect(fresh.created).toBe(true);
        expect(fresh.groupId).not.toBe(dm.groupId);

        const snap = await metadata(inviteeClient, fresh.groupId);
        expect(snap.members.find((m) => m.userId === invitee.id)?.status).toBe("accepted");
        expect(snap.members.find((m) => m.userId === inviter.id)?.status).toBe("invited");

        const optOutAfter = await withPg(async (pg) =>
          pg.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM public.dm_opt_outs WHERE user_id = $1 AND other_user_id = $2",
            [invitee.id, inviter.id],
          ),
        );
        expect(optOutAfter.rows[0]?.count).toBe(0);
      });

      it("blocks the original decliner once the inviter declines the fresh DM the other way", async () => {
        const [first, second] = await createTestUsers(2);
        const firstClient = authenticateAs(first);
        const secondClient = authenticateAs(second);

        const dm = await rpcDecoded(firstClient, "get_or_create_dm", await dmArgs(first, second.id), decodeMutationAck);
        await rpc<MutationAck>(secondClient, "decline_invitation", {
          p_group_id: dm.groupId,
        });

        const fresh = await rpcDecoded(secondClient, "get_or_create_dm", await dmArgs(second, first.id), decodeMutationAck);
        expect(fresh.created).toBe(true);

        await rpc<MutationAck>(firstClient, "decline_invitation", {
          p_group_id: fresh.groupId,
        });

        const reverseOptOut = await withPg(async (pg) =>
          pg.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM public.dm_opt_outs WHERE user_id = $1 AND other_user_id = $2",
            [first.id, second.id],
          ),
        );
        expect(reverseOptOut.rows[0]?.count).toBe(1);

        const retry = await dmArgs(second, first.id);
        await expectDenied(() => secondClient.rpc("get_or_create_dm", retry), "member_excluded", retry.p_group_id);
      });

      it("returns the same pending DM for repeated opens without flipping the counterparty to accepted", async () => {
        const dm1 = await rpcDecoded(c1, "get_or_create_dm", await dmArgs(u1, u7.id), decodeMutationAck);
        expect(dm1.created).toBe(true);

        const dm2 = await rpcDecoded(c1, "get_or_create_dm", await dmArgs(u1, u7.id), decodeMutationAck);
        expect(dm2.groupId).toBe(dm1.groupId);
        expect(dm2.created).toBe(false);
        expect(dm2.eventId).toBeNull();

        const dm3 = await rpcDecoded(c7, "get_or_create_dm", await dmArgs(u7, u1.id), decodeMutationAck);
        expect(dm3.groupId).toBe(dm1.groupId);
        expect(dm3.created).toBe(false);
        expect(dm3.eventId).toBeNull();

        const snap = await metadata(c1, dm1.groupId);
        const counterparty = snap.members.find((m) => m.userId === u7.id);
        expect(counterparty?.status).toBe("invited");
        expect(counterparty?.acceptedAt).toBeNull();
      });
    });

  },
);

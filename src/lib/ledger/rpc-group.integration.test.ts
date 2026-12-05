import { describe, it, expect, beforeAll } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady, untrackTestGroup } from "@/test/integration-setup";
import {
  createTestUsers,
  authenticateAs,
  createGroup,
  createGroupWithMembers,
  acceptInvitation,
  createExpense,
  equalSplitPayload,
  getBalances,
  withPg,
  expectRpcError,
  type TestUser,
} from "@/test/integration-helpers";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

interface UserProfile {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

interface MeProfile extends UserProfile {
  email: string;
  pixKeyType: string | null;
  pixKeyHint: string | null;
  onboarded: boolean;
  notificationPreferences: Record<string, unknown> | null;
}

interface GroupMember {
  groupId: string;
  userId: string;
  status: "invited" | "accepted";
  invitedBy: string | null;
  acceptedAt: string | null;
  user: UserProfile;
}

interface GroupInfo {
  id: string;
  kind: "group" | "dm";
  name: string;
  creatorId: string;
  dmUserA: string | null;
  dmUserB: string | null;
  ledgerVersion: number;
  createdAt: string;
}

interface GroupSnapshot {
  group: GroupInfo;
  members: GroupMember[];
  balances: Array<{ kind: string; participantId: string; netCents: number }>;
  settlements: unknown[];
  recentExpenses: unknown[];
  lastEventId: number;
  unreadCount: number;
  lastMessage: unknown | null;
  lastActivityAt: string;
  expenseCount: number;
}

interface BootstrapPayload {
  me: MeProfile;
  groups: GroupSnapshot[];
  serverTime: string;
}

interface MutationAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

interface SettlementAck {
  settlementId: string;
  groupId: string;
  ledgerVersion: number;
  eventId: number;
}

interface DmAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
  created: boolean;
}

interface InviteLinkAck {
  groupId: string;
  token: string;
  expiresAt: string | null;
  maxUses: number | null;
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

describe.skipIf(!isIntegrationTestReady)(
  "Phase 1 ledger group RPCs integration tests",
  () => {
    let u1: TestUser;
    let u2: TestUser;
    let u3: TestUser;
    let u4: TestUser;
    let u5: TestUser;
    let u7: TestUser;

    let c1: SupabaseClient;
    let c2: SupabaseClient;
    let c3: SupabaseClient;
    let c5: SupabaseClient;
    let c7: SupabaseClient;

    beforeAll(async () => {
      const users = await createTestUsers(7);
      [u1, u2, u3, u4, u5, , u7] = users;

      c1 = authenticateAs(u1);
      c2 = authenticateAs(u2);
      c3 = authenticateAs(u3);
      c5 = authenticateAs(u5);
      c7 = authenticateAs(u7);

    });

    describe("group creation, invitation, and membership lifecycle", () => {
      it("fails with user_not_found when creating group with a nonexistent user id", async () => {
        const fakeUserId = crypto.randomUUID();
        const err = await expectError(
          c1.rpc("create_group", {
            p_name: "Invalid Member Group",
            p_member_ids: [fakeUserId],
          }),
        );
        expect(err).toBe("user_not_found");
      });

      it("fails with invalid_argument above 50 member ids and leaves no group behind", async () => {
        const before = await withPg((pg) =>
          pg.query("select count(*)::int as n from groups where creator_id = $1", [u1.id]),
        );
        const err = await expectError(
          c1.rpc("create_group", {
            p_name: "Grupo Cheio",
            p_member_ids: Array.from({ length: 51 }, () => crypto.randomUUID()),
          }),
        );
        expect(err).toBe("invalid_argument");
        const after = await withPg((pg) =>
          pg.query("select count(*)::int as n from groups where creator_id = $1", [u1.id]),
        );
        expect(after.rows[0].n).toBe(before.rows[0].n);
      });

      it("accepts a 50-member invite list", async () => {
        const members = await createTestUsers(50);
        const ack = await rpc<MutationAck>(c1, "create_group", {
          p_name: "Grupo Cinquenta",
          p_member_ids: members.map((member) => member.id),
        });
        const snap = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: ack.groupId,
        });
        expect(snap.members).toHaveLength(51);
        expect(snap.members.filter((member) => member.status === "invited")).toHaveLength(50);
      });

      it("handles creation with invitees, bootstrap status, accept, decline, re-accept, and invite by member", async () => {
        const createData = await rpc<MutationAck>(c1, "create_group", {
          p_name: "Projeto Viagem",
          p_member_ids: [u2.id, u3.id],
        });
        const groupId = createData.groupId;
        expect(groupId).toBeDefined();
        expect(createData.ledgerVersion).toBeDefined();
        expect(createData.eventId).not.toBeNull();

        const snap1 = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: groupId,
        });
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

        const boot2 = await rpc<BootstrapPayload>(c2, "bootstrap");
        const bootGroup2 = boot2.groups.find((g) => g.group.id === groupId);
        expect(bootGroup2).toBeDefined();
        const bootMember2 = bootGroup2?.members.find((m) => m.userId === u2.id);
        expect(bootMember2?.status).toBe("invited");

        const acceptAck = await rpc<MutationAck>(c2, "accept_invitation", {
          p_group_id: groupId,
        });
        expect(acceptAck.groupId).toBe(groupId);

        const snapAfterAccept = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: groupId,
        });
        const m2AfterAccept = snapAfterAccept.members.find(
          (m) => m.userId === u2.id,
        );
        expect(m2AfterAccept?.status).toBe("accepted");
        expect(typeof m2AfterAccept?.acceptedAt).toBe("string");

        const declineAck = await rpc<MutationAck>(c3, "decline_invitation", {
          p_group_id: groupId,
        });
        expect(declineAck.groupId).toBe(groupId);

        const snapAfterDecline = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: groupId,
        });
        expect(
          snapAfterDecline.members.some((m) => m.userId === u3.id),
        ).toBe(false);

        const reAcceptErr = await expectError(
          c3.rpc("accept_invitation", { p_group_id: groupId }),
        );
        expect(reAcceptErr).toBe("not_invited");

        const inviteData = await rpc<MutationAck>(c2, "invite_member", {
          p_group_id: groupId,
          p_user_id: u4.id,
        });
        expect(inviteData.groupId).toBe(groupId);

        const snapAfterInvite = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: groupId,
        });
        const m4 = snapAfterInvite.members.find((m) => m.userId === u4.id);
        expect(m4?.status).toBe("invited");
        expect(m4?.invitedBy).toBe(u2.id);

        const reInviteData = await rpc<MutationAck>(c2, "invite_member", {
          p_group_id: groupId,
          p_user_id: u4.id,
        });
        expect(reInviteData.groupId).toBe(groupId);
        expect(reInviteData.eventId).toBeNull();

        const alreadyErr = await expectError(
          c1.rpc("invite_member", {
            p_group_id: groupId,
            p_user_id: u2.id,
          }),
        );
        expect(alreadyErr).toBe("already_member");
      });
    });

    describe("non-onboarded user references", () => {
      it("treats a non-onboarded id exactly like an unknown id", async () => {
        const [pending] = await createTestUsers(1, { onboarded: false });
        const randomId = crypto.randomUUID();

        expect(
          await expectError(
            c1.rpc("create_group", {
              p_name: "Grupo Pendente",
              p_member_ids: [pending.id],
            }),
          ),
        ).toBe("user_not_found");
        expect(
          await expectError(
            c1.rpc("create_group", {
              p_name: "Grupo Desconhecido",
              p_member_ids: [randomId],
            }),
          ),
        ).toBe("user_not_found");

        const group = await rpc<MutationAck>(c1, "create_group", {
          p_name: "Grupo Referencias",
          p_member_ids: [],
        });
        expect(
          await expectError(
            c1.rpc("invite_member", {
              p_group_id: group.groupId,
              p_user_id: pending.id,
            }),
          ),
        ).toBe("user_not_found");
        expect(
          await expectError(
            c1.rpc("invite_member", {
              p_group_id: group.groupId,
              p_user_id: randomId,
            }),
          ),
        ).toBe("user_not_found");

        expect(
          await expectError(c1.rpc("get_or_create_dm", { p_user_id: pending.id })),
        ).toBe("user_not_found");
        expect(
          await expectError(c1.rpc("get_or_create_dm", { p_user_id: randomId })),
        ).toBe("user_not_found");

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

      it("refuses create_expense_with_group for a non-onboarded member id", async () => {
        const [pending] = await createTestUsers(1, { onboarded: false });
        const before = await withPg((pg) =>
          pg.query(
            "select count(*)::int as n from groups where creator_id = $1",
            [u1.id],
          ),
        );

        expect(
          await expectError(
            c1.rpc("create_expense_with_group", {
              p_client_id: crypto.randomUUID(),
              p_group_name: "Grupo Pendente",
              p_member_ids: [pending.id],
              p_occurred_on: "2026-09-19",
              p_title: "Jantar",
              p_merchant_name: "Cantina",
              p_expense_type: "single_amount",
              p_total_cents: 10000,
              p_service_fee_bps: 0,
              p_fixed_fee_cents: 0,
              p_payload: equalSplitPayload([u1.id, pending.id], 10000),
              p_chave_acesso: null,
            }),
          ),
        ).toBe("user_not_found");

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
        const group = await rpc<MutationAck>(c1, "create_group", {
          p_name: "Grupo Onboarded",
          p_member_ids: [fresh.id],
        });
        const snap = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: group.groupId,
        });
        expect(
          snap.members.find((member) => member.userId === fresh.id)?.status,
        ).toBe("invited");

        const dm = await rpc<DmAck>(c1, "get_or_create_dm", {
          p_user_id: fresh.id,
        });
        expect(dm.created).toBe(true);
      });
    });

    describe("leave_group, remove_member, and delete_group", () => {
      it("enforces not_creator on remove_member", async () => {
        const groupId = await createGroupWithMembers(u1, [u2], "Removal Group");
        const err = await expectError(
          c2.rpc("remove_member", {
            p_group_id: groupId,
            p_user_id: u1.id,
          }),
        );
        expect(err).toBe("not_creator");
      });

      it("blocks leave_group by outstanding_balance until the payment is recorded, then excludes group from bootstrap", async () => {
        const groupId = await createGroupWithMembers(u1, [u2], "Leave Group");

        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u1.id, u2.id], 1000, 0),
        });

        const balancesBefore = await getBalances(groupId);
        const leaverBalance = balancesBefore.find(
          (b) => b.participant_id === u2.id,
        );
        expect(leaverBalance?.net_cents).toBe(-500);

        const leaveErr = await expectError(
          c2.rpc("leave_group", { p_group_id: groupId }),
        );
        expect(leaveErr).toBe("outstanding_balance");

        const opId = crypto.randomUUID();
        const recordData = await rpc<SettlementAck>(c2, "record_settlement", {
          p_operation_id: opId,
          p_group_id: groupId,
          p_from_user_id: u2.id,
          p_to_user_id: u1.id,
          p_amount_cents: 500,
        });
        expect(recordData.settlementId).toBeDefined();

        const balancesAfter = await getBalances(groupId);
        expect(balancesAfter).toHaveLength(0);

        const leaveAck = await rpc<MutationAck>(c2, "leave_group", {
          p_group_id: groupId,
        });
        expect(leaveAck.groupId).toBe(groupId);

        const bootLeaver = await rpc<BootstrapPayload>(c2, "bootstrap");
        const foundGroup = bootLeaver.groups.find(
          (g) => g.group.id === groupId,
        );
        expect(foundGroup).toBeUndefined();
      });

      it("never lets the creator destroy a shared group's financial history", async () => {
        const groupId = await createGroupWithMembers(u1, [u2], "Delete Group");

        await createExpense(u1, {
          groupId,
          totalCents: 600,
          payload: equalSplitPayload([u1.id, u2.id], 600, 0),
        });

        const deleteErr = await expectError(
          c1.rpc("delete_group", { p_group_id: groupId }),
        );
        expect(deleteErr).toBe("outstanding_balance");

        const settlement = await rpc<SettlementAck>(c2, "record_settlement", {
          p_operation_id: crypto.randomUUID(),
          p_group_id: groupId,
          p_from_user_id: u2.id,
          p_to_user_id: u1.id,
          p_amount_cents: 300,
        });
        expect(settlement.settlementId).toBeDefined();

        const settledErr = await expectError(
          c1.rpc("delete_group", { p_group_id: groupId }),
        );
        expect(settledErr).toBe("group_has_history");

        const bootMember = await rpc<BootstrapPayload>(c2, "bootstrap");
        expect(
          bootMember.groups.find((g) => g.group.id === groupId),
        ).toBeDefined();
      });

      it("deletes a solo group the creator never shared", async () => {
        const groupId = await createGroupWithMembers(u1, [], "Solo Group");

        await createExpense(u1, {
          groupId,
          totalCents: 600,
          payload: equalSplitPayload([u1.id], 600, 0),
        });

        const deleteAck = await rpc<{ groupId: string }>(c1, "delete_group", {
          p_group_id: groupId,
        });
        expect(deleteAck.groupId).toBe(groupId);

        const bootCreator = await rpc<BootstrapPayload>(c1, "bootstrap");
        expect(
          bootCreator.groups.find((g) => g.group.id === groupId),
        ).toBeUndefined();
      });

      it("requires current accepted membership for remove_member and delete_group after creator leaves", async () => {
        const [owner, peer] = await createTestUsers(2);
        const cOwner = authenticateAs(owner);

        const groupId = await createGroupWithMembers(owner, [peer], "Abandoned Group");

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

      const zeroNetPayload = (a: string, b: string, cents: number) => {
        const half = cents / 2;
        return {
          items: [],
          participants: [
            { kind: "user", userId: a },
            { kind: "user", userId: b },
          ],
          shares: [half, half],
          payers: [
            { participantIndex: 0, amountCents: half },
            { participantIndex: 1, amountCents: half },
          ],
          itemAssignments: null,
        };
      };

      it("keeps the creator from destroying history a departed member once shared", async () => {
        const groupId = await createGroupWithMembers(u1, [u2], "Latch Anchor");

        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: zeroNetPayload(u1.id, u2.id, 1000),
        });

        const leaveAck = await rpc<MutationAck>(c2, "leave_group", {
          p_group_id: groupId,
        });
        expect(leaveAck.groupId).toBe(groupId);

        const deleteErr = await expectError(
          c1.rpc("delete_group", { p_group_id: groupId }),
        );
        expect(deleteErr).toBe("group_has_history");

        await expect(await latchOf(groupId)).toBe(true);

        const facts = await withPg(async (pg) => {
          const { rows } = await pg.query<{ id: string }>(
            "select id from public.expenses where group_id = $1",
            [groupId],
          );
          return rows;
        });
        expect(facts).toHaveLength(1);
      });

      it("sets the latch when an expense lands in a group with two accepted members", async () => {
        const groupId = await createGroupWithMembers(u1, [u2], "Latch Pair");
        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: zeroNetPayload(u1.id, u2.id, 1000),
        });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a solo creation names an invited user", async () => {
        const groupId = (await createGroup(u1, "Latch Solo Named", [u2.id])).groupId;
        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: {
            items: [],
            participants: [
              { kind: "user", userId: u1.id },
              { kind: "user", userId: u2.id },
            ],
            shares: [500, 500],
            payers: [{ participantIndex: 0, amountCents: 1000 }],
            itemAssignments: null,
          },
        });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when an edit names a newly invited user", async () => {
        const groupId = (await createGroup(u1, "Latch Edit Named", [])).groupId;
        const expense = await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u1.id], 1000),
        });
        expect(await latchOf(groupId)).toBe(false);

        await rpc<MutationAck>(c1, "invite_member", {
          p_group_id: groupId,
          p_user_id: u2.id,
        });
        await rpc<MutationAck>(c1, "edit_expense", {
          p_expense_id: expense.expenseId,
          p_expected_version_no: expense.versionNo,
          p_occurred_on: new Date().toISOString().slice(0, 10),
          p_title: "Latch Edit Named",
          p_merchant_name: null,
          p_expense_type: "single_amount",
          p_total_cents: 1000,
          p_service_fee_bps: 0,
          p_fixed_fee_cents: 0,
          p_payload: {
            items: [],
            participants: [
              { kind: "user", userId: u1.id },
              { kind: "user", userId: u2.id },
            ],
            shares: [500, 500],
            payers: [{ participantIndex: 0, amountCents: 1000 }],
            itemAssignments: null,
          },
        });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a restore reactivates facts shared with the group", async () => {
        const groupId = (await createGroup(u1, "Latch Restore", [])).groupId;
        const expense = await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u1.id], 1000),
        });
        await rpc<MutationAck>(c1, "delete_expense", {
          p_expense_id: expense.expenseId,
        });
        await rpc<MutationAck>(c1, "invite_member", {
          p_group_id: groupId,
          p_user_id: u2.id,
        });
        await acceptInvitation(u2, groupId);
        await clearLatch(groupId);

        await rpc<MutationAck>(c1, "restore_expense", {
          p_expense_id: expense.expenseId,
        });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when an acceptance joins a group that already holds facts", async () => {
        const groupId = (await createGroup(u1, "Latch Accept Facts", [])).groupId;
        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u1.id], 1000),
        });
        expect(await latchOf(groupId)).toBe(false);

        await rpc<MutationAck>(c1, "invite_member", {
          p_group_id: groupId,
          p_user_id: u2.id,
        });
        await acceptInvitation(u2, groupId);
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a link join lands on a group that already holds facts", async () => {
        const groupId = (await createGroup(u1, "Latch Link Facts", [])).groupId;
        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u1.id], 1000),
        });
        expect(await latchOf(groupId)).toBe(false);

        const link = await rpc<InviteLinkAck>(c1, "create_invite_link", {
          p_group_id: groupId,
        });
        await rpc<MutationAck>(c3, "join_via_link", { p_token: link.token });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a guest claim grants membership for an existing expense", async () => {
        const groupId = (await createGroup(u1, "Latch Guest Claim", [])).groupId;
        const expense = await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: {
            items: [],
            participants: [
              { kind: "user", userId: u1.id },
              { kind: "guest", displayName: "Cobrador" },
            ],
            shares: [500, 500],
            payers: [{ participantIndex: 0, amountCents: 1000 }],
            itemAssignments: null,
          },
        });
        expect(await latchOf(groupId)).toBe(false);

        const view = await rpc<{
          participants: Array<{ kind: string; guest: { id: string } | null }>;
        }>(c1, "get_expense", { p_expense_id: expense.expenseId });
        const guest = view.participants.find((p) => p.kind === "guest");
        const token = await rpc<{ token: string }>(c1, "create_guest_claim_token", {
          p_guest_id: guest?.guest?.id ?? "",
        });
        await rpc<unknown>(c5, "claim_guest", { p_token: token.token });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("sets the latch when a settlement is recorded", async () => {
        const groupId = await createGroupWithMembers(u1, [u2], "Latch Settlement");
        await createExpense(u1, {
          groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u1.id, u2.id], 1000),
        });
        await clearLatch(groupId);

        await rpc<SettlementAck>(c2, "record_settlement", {
          p_operation_id: crypto.randomUUID(),
          p_group_id: groupId,
          p_from_user_id: u2.id,
          p_to_user_id: u1.id,
          p_amount_cents: 500,
        });
        expect(await latchOf(groupId)).toBe(true);
      });

      it("does not set the latch for an empty group holding only an invitation", async () => {
        const groupId = (await createGroup(u1, "Latch Empty Invite", [u2.id])).groupId;
        expect(await latchOf(groupId)).toBe(false);

        await acceptInvitation(u2, groupId);
        expect(await latchOf(groupId)).toBe(false);
      });

      it("does not set the latch for a zero-net solo expense and still deletes the group", async () => {
        const groupId = (await createGroup(u1, "Latch Solo Zero", [])).groupId;
        await createExpense(u1, {
          groupId,
          totalCents: 600,
          payload: equalSplitPayload([u1.id], 600),
        });
        expect(await latchOf(groupId)).toBe(false);

        const deleteAck = await rpc<{ groupId: string }>(c1, "delete_group", {
          p_group_id: groupId,
        });
        expect(deleteAck.groupId).toBe(groupId);
      });

      describe("deletion matrix", () => {
        it("keeps outstanding_balance ahead of group_has_history", async () => {
          const groupId = await createGroupWithMembers(u1, [u2], "Latch Matrix Debt");
          await createExpense(u1, {
            groupId,
            totalCents: 1000,
            payload: equalSplitPayload([u1.id, u2.id], 1000),
          });
          expect(await latchOf(groupId)).toBe(true);

          const err = await expectError(
            c1.rpc("delete_group", { p_group_id: groupId }),
          );
          expect(err).toBe("outstanding_balance");
        });

        it("denies with group_has_history when only the latch applies", async () => {
          const groupId = await createGroupWithMembers(u1, [u2], "Latch Matrix Latch");
          await createExpense(u1, {
            groupId,
            totalCents: 1000,
            payload: zeroNetPayload(u1.id, u2.id, 1000),
          });
          await rpc<MutationAck>(c2, "leave_group", { p_group_id: groupId });

          const err = await expectError(
            c1.rpc("delete_group", { p_group_id: groupId }),
          );
          expect(err).toBe("group_has_history");
        });

        it("still deletes a membered group with no facts and no latch", async () => {
          const groupId = await createGroupWithMembers(u1, [u2], "Latch Matrix Empty");
          expect(await latchOf(groupId)).toBe(false);

          const ack = await rpc<{ groupId: string }>(c1, "delete_group", {
            p_group_id: groupId,
          });
          expect(ack.groupId).toBe(groupId);
        });
      });

      describe("financial-history backfill", () => {
        const backfillSql = `
UPDATE public.groups g
SET financial_history_shared_at = COALESCE(
      (
        SELECT MIN(e.created_at) FROM public.expenses e WHERE e.group_id = g.id
      ),
      (
        SELECT MIN(s.created_at) FROM public.settlements s WHERE s.group_id = g.id
      )
    )
WHERE (
      EXISTS (SELECT 1 FROM public.expenses e WHERE e.group_id = g.id)
      OR EXISTS (SELECT 1 FROM public.settlements s WHERE s.group_id = g.id)
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.group_members m
        WHERE m.group_id = g.id AND m.user_id <> g.creator_id
      )
      OR EXISTS (
        SELECT 1 FROM public.group_events ev
        WHERE ev.group_id = g.id
          AND ev.kind IN ('member_joined', 'member_left', 'member_removed')
      )
      OR EXISTS (
        SELECT 1
        FROM public.expenses e
        JOIN public.expense_versions ev
          ON ev.expense_id = e.id AND ev.version_no = e.current_version_no,
        LATERAL jsonb_array_elements(
          CASE
            WHEN jsonb_typeof(ev.payload->'participants') = 'array'
            THEN ev.payload->'participants'
            ELSE '[]'::jsonb
          END
        ) AS pp(p)
        WHERE e.group_id = g.id
          AND pp.p->>'kind' = 'user'
          AND pp.p ? 'userId'
          AND (pp.p->>'userId')::uuid <> g.creator_id
      )
      OR EXISTS (
        SELECT 1 FROM public.settlements s
        WHERE s.group_id = g.id
          AND (s.from_user_id <> g.creator_id OR s.to_user_id <> g.creator_id)
      )
    );
`;

        const runBackfill = () =>
          withPg(async (pg) => {
            await pg.query(backfillSql);
          });
        it("latches a surviving noncreator membership beside facts", async () => {
          const groupId = (await createGroup(u1, "Backfill Surviving Member", [u2.id])).groupId;
          await createExpense(u1, {
            groupId,
            totalCents: 1000,
            payload: equalSplitPayload([u1.id], 1000),
          });
          await clearLatch(groupId);

          await runBackfill();
          expect(await latchOf(groupId)).toBe(true);
        });

        it("latches member join and leave events after the membership is gone", async () => {
          const groupId = await createGroupWithMembers(u1, [u2], "Backfill Departed");
          await createExpense(u1, {
            groupId,
            totalCents: 1000,
            payload: zeroNetPayload(u1.id, u2.id, 1000),
          });
          await rpc<MutationAck>(c2, "leave_group", { p_group_id: groupId });
          await clearLatch(groupId);

          await runBackfill();
          expect(await latchOf(groupId)).toBe(true);
        });

        it("latches a noncreator participant in the current facts", async () => {
          const groupId = crypto.randomUUID();
          const expenseId = crypto.randomUUID();
          await withPg(async (pg) => {
            await pg.query("BEGIN");
            await pg.query(
              "insert into public.groups (id, kind, name, creator_id) " +
                "values ($1, 'group', 'Backfill Participant', $2)",
              [groupId, u1.id],
            );
            await pg.query(
              "insert into public.expenses (id, client_id, group_id, creator_id) " +
                "values ($1, $2, $3, $4)",
              [expenseId, crypto.randomUUID(), groupId, u1.id],
            );
            await pg.query(
              "insert into public.expense_versions " +
                "(expense_id, version_no, author_id, occurred_on, title, expense_type, total_cents, payload) " +
                "values ($1, 1, $2, current_date, 'Backfill Participant', 'single_amount', 1000, $3)",
              [
                expenseId,
                u1.id,
                JSON.stringify({
                  items: [],
                  participants: [
                    { kind: "user", userId: u1.id },
                    { kind: "user", userId: u2.id },
                  ],
                  shares: [500, 500],
                  payers: [{ participantIndex: 0, amountCents: 1000 }],
                  itemAssignments: null,
                }),
              ],
            );
            await pg.query("COMMIT");
          });
          untrackTestGroup(groupId);

          await runBackfill();
          expect(await latchOf(groupId)).toBe(true);
        });

        it("does not latch an invitation that ended before any sharing", async () => {
          const groupId = (await createGroup(u1, "Backfill Declined", [u2.id])).groupId;
          await createExpense(u1, {
            groupId,
            totalCents: 1000,
            payload: equalSplitPayload([u1.id], 1000),
          });
          await rpc<MutationAck>(c2, "decline_invitation", { p_group_id: groupId });
          await clearLatch(groupId);

          await runBackfill();
          expect(await latchOf(groupId)).toBe(false);

          const ack = await rpc<{ groupId: string }>(c1, "delete_group", {
            p_group_id: groupId,
          });
          expect(ack.groupId).toBe(groupId);
        });

        it("does not latch solo facts with no sharing evidence", async () => {
          const groupId = (await createGroup(u1, "Backfill Solo", [])).groupId;
          await createExpense(u1, {
            groupId,
            totalCents: 600,
            payload: equalSplitPayload([u1.id], 600),
          });
          await clearLatch(groupId);

          await runBackfill();
          expect(await latchOf(groupId)).toBe(false);
        });
      });
    });

    describe("direct messages (DM)", () => {
      it("prevents self-DM with invalid_argument", async () => {
        const err = await expectError(
          c1.rpc("get_or_create_dm", { p_user_id: u1.id }),
        );
        expect(err).toBe("invalid_argument");
      });

      it("creates DM idempotently with canonical user ordering, kind dm, name empty, and blocks leave_group", async () => {
        const dm1 = await rpc<DmAck>(c1, "get_or_create_dm", {
          p_user_id: u2.id,
        });
        expect(dm1.created).toBe(true);
        expect(dm1.groupId).toBeDefined();

        const dm2 = await rpc<DmAck>(c2, "get_or_create_dm", {
          p_user_id: u1.id,
        });
        expect(dm2.groupId).toBe(dm1.groupId);
        expect(dm2.created).toBe(false);

        const snap = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: dm1.groupId,
        });
        expect(snap.group.kind).toBe("dm");
        expect(snap.group.name).toBe("");
        expect(snap.group.dmUserA).toBeDefined();
        expect(snap.group.dmUserB).toBeDefined();
        expect(snap.group.dmUserA! < snap.group.dmUserB!).toBe(true);

        const leaveErr = await expectError(
          c1.rpc("leave_group", { p_group_id: dm1.groupId }),
        );
        expect(leaveErr).toBe("cannot_leave_dm");
      });

      it("rejects third-user invitation into an accepted DM with invalid_operation", async () => {
        const [alice, bob, carol] = await createTestUsers(3);
        const cAlice = authenticateAs(alice);

        const dm = await rpc<DmAck>(cAlice, "get_or_create_dm", {
          p_user_id: bob.id,
        });
        await acceptInvitation(bob, dm.groupId);

        const inviteErr = await expectError(
          cAlice.rpc("invite_member", {
            p_group_id: dm.groupId,
            p_user_id: carol.id,
          }),
        );
        expect(inviteErr).toBe("invalid_operation");
      });

      it("rejects invite link operations and join_via_link on a DM with invalid_operation", async () => {
        const [alice, bob, carol] = await createTestUsers(3);
        const cAlice = authenticateAs(alice);
        const cCarol = authenticateAs(carol);

        const dm = await rpc<DmAck>(cAlice, "get_or_create_dm", {
          p_user_id: bob.id,
        });

        const linkErr = await expectError(
          cAlice.rpc("create_invite_link", {
            p_group_id: dm.groupId,
          }),
        );
        expect(linkErr).toBe("invalid_operation");

        const token = "test_dm_link_" + crypto.randomUUID().replace(/-/g, "");
        await withPg(async (pg) => {
          await pg.query(
            `INSERT INTO public.group_invite_links (group_id, token, created_by, is_active)
             VALUES ($1, $2, $3, true)`,
            [dm.groupId, token, alice.id],
          );
        });

        const joinErr = await expectError(
          cCarol.rpc("join_via_link", {
            p_token: token,
          }),
        );
        expect(joinErr).toBe("invalid_operation");
      });

      it("repairs noncanonical DM members by deleting them while preserving canonical members and history", async () => {
        const [alice, bob, carol] = await createTestUsers(3);
        const cAlice = authenticateAs(alice);

        const dm = await rpc<DmAck>(cAlice, "get_or_create_dm", {
          p_user_id: bob.id,
        });
        await acceptInvitation(bob, dm.groupId);

        await withPg(async (pg) => {
          await pg.query(
            `INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
             VALUES ($1, $2, 'accepted', now())`,
            [dm.groupId, carol.id],
          );
        });

        const beforeSnap = await rpc<GroupSnapshot>(cAlice, "get_group", {
          p_group_id: dm.groupId,
        });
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

        const afterSnap = await rpc<GroupSnapshot>(cAlice, "get_group", {
          p_group_id: dm.groupId,
        });
        const memberIds = afterSnap.members.map((m) => m.userId);
        expect(memberIds).not.toContain(carol.id);
        expect(memberIds).toContain(alice.id);
        expect(memberIds).toContain(bob.id);
        expect(afterSnap.members.every((m) => m.status === "accepted")).toBe(true);
      });
    });

    describe("DM consent flow", () => {
      it("creates a pending DM: actor accepted, counterparty invited with invited_by and null accepted_at", async () => {
        const dm = await rpc<DmAck>(c2, "get_or_create_dm", {
          p_user_id: u3.id,
        });
        expect(dm.created).toBe(true);
        expect(dm.eventId).not.toBeNull();

        const snap = await rpc<GroupSnapshot>(c2, "get_group", {
          p_group_id: dm.groupId,
        });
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
        const dm = await rpc<DmAck>(initiatorClient, "get_or_create_dm", {
          p_user_id: invitee.id,
        });
        const ack = await rpc<{ expenseId: string }>(initiatorClient, "create_expense", {
          p_client_id: crypto.randomUUID(),
          p_group_id: dm.groupId,
          p_occurred_on: new Date().toISOString().slice(0, 10),
          p_title: "Almoço",
          p_merchant_name: null,
          p_expense_type: "single_amount",
          p_total_cents: 1000,
          p_service_fee_bps: 0,
          p_fixed_fee_cents: 0,
          p_payload: equalSplitPayload([initiator.id, invitee.id], 1000, 0),
        });
        expect(ack.expenseId).toBeTruthy();

        const balances = await getBalances(dm.groupId);
        expect(balances.find((row) => row.participant_id === invitee.id)?.net_cents).toBe(-500);
      });

      it("blocks record_settlement toward the invited counterparty with counterparty_not_member", async () => {
        const dm = await rpc<DmAck>(c2, "get_or_create_dm", {
          p_user_id: u3.id,
        });
        const err = await expectError(
          c2.rpc("record_settlement", {
            p_operation_id: crypto.randomUUID(),
            p_group_id: dm.groupId,
            p_from_user_id: u2.id,
            p_to_user_id: u3.id,
            p_amount_cents: 100,
          }),
        );
        expect(err).toBe("counterparty_not_member");
      });

      it("lets the initiator chat but rejects messages from the invited counterparty", async () => {
        const dm = await rpc<DmAck>(c2, "get_or_create_dm", {
          p_user_id: u3.id,
        });

        const message = await rpc<{ id: string; content: string }>(
          c2,
          "send_message",
          {
            p_client_id: crypto.randomUUID(),
            p_group_id: dm.groupId,
            p_content: "Oi! Vamos dividir o almoço?",
          },
        );
        expect(message.content).toBe("Oi! Vamos dividir o almoço?");

        const invitedErr = await expectError(
          c3.rpc("send_message", {
            p_client_id: crypto.randomUUID(),
            p_group_id: dm.groupId,
            p_content: "Ainda não aceitei",
          }),
        );
        expect(invitedErr).toBe("not_a_member");
      });

      it("prunes the invited viewer's snapshot to self plus inviter with no money, expenses, or last message", async () => {
        const dm = await rpc<DmAck>(c2, "get_or_create_dm", {
          p_user_id: u3.id,
        });

        const snap = await rpc<GroupSnapshot>(c3, "get_group", {
          p_group_id: dm.groupId,
        });
        expect(snap.members).toHaveLength(2);
        expect(
          snap.members.find((m) => m.userId === u3.id)?.invitedBy,
        ).toBe(u2.id);
        expect(snap.balances).toEqual([]);
        expect(snap.settlements).toEqual([]);
        expect(snap.recentExpenses).toEqual([]);
        expect(snap.lastMessage).toBeNull();
      });

      it("keeps shared expense balances correct once the counterparty accepts", async () => {
        const dm = await rpc<DmAck>(c2, "get_or_create_dm", {
          p_user_id: u3.id,
        });

        const acceptAck = await rpc<MutationAck>(c3, "accept_invitation", {
          p_group_id: dm.groupId,
        });
        expect(acceptAck.groupId).toBe(dm.groupId);

        const expense = await createExpense(u2, {
          groupId: dm.groupId,
          totalCents: 1000,
          payload: equalSplitPayload([u2.id, u3.id], 1000, 0),
        });
        expect(expense.expenseId).toBeDefined();

        const balances = await getBalances(dm.groupId);
        const payerBalance = balances.find((b) => b.participant_id === u2.id);
        const counterpartyBalance = balances.find(
          (b) => b.participant_id === u3.id,
        );
        expect(payerBalance?.net_cents).toBe(500);
        expect(counterpartyBalance?.net_cents).toBe(-500);
      });

      it("removes the whole DM group when the invitation is declined, blocks the inviter's re-invite, and lets the decliner reach out", async () => {
        const [inviter, invitee] = await createTestUsers(2);
        const inviterClient = authenticateAs(inviter);
        const inviteeClient = authenticateAs(invitee);

        const dm = await rpc<DmAck>(inviterClient, "get_or_create_dm", {
          p_user_id: invitee.id,
        });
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

        const goneErr = await expectError(
          inviterClient.rpc("get_group", { p_group_id: dm.groupId }),
        );
        expect(goneErr).toBe("not_a_member");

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

        const blockedErr = await expectError(
          inviterClient.rpc("get_or_create_dm", { p_user_id: invitee.id }),
        );
        expect(blockedErr).toBe("member_excluded");

        const pairAfter = await countPairState();
        expect(pairAfter.members).toBe(pairBefore.members);
        expect(pairAfter.invites).toBe(pairBefore.invites);

        const fresh = await rpc<DmAck>(inviteeClient, "get_or_create_dm", {
          p_user_id: inviter.id,
        });
        expect(fresh.created).toBe(true);
        expect(fresh.groupId).not.toBe(dm.groupId);

        const snap = await rpc<GroupSnapshot>(inviteeClient, "get_group", {
          p_group_id: fresh.groupId,
        });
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

        const dm = await rpc<DmAck>(firstClient, "get_or_create_dm", {
          p_user_id: second.id,
        });
        await rpc<MutationAck>(secondClient, "decline_invitation", {
          p_group_id: dm.groupId,
        });

        const fresh = await rpc<DmAck>(secondClient, "get_or_create_dm", {
          p_user_id: first.id,
        });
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

        const blockedErr = await expectError(
          secondClient.rpc("get_or_create_dm", { p_user_id: first.id }),
        );
        expect(blockedErr).toBe("member_excluded");
      });

      it("returns the same pending DM for repeated opens without flipping the counterparty to accepted", async () => {
        const dm1 = await rpc<DmAck>(c1, "get_or_create_dm", {
          p_user_id: u7.id,
        });
        expect(dm1.created).toBe(true);

        const dm2 = await rpc<DmAck>(c1, "get_or_create_dm", {
          p_user_id: u7.id,
        });
        expect(dm2.groupId).toBe(dm1.groupId);
        expect(dm2.created).toBe(false);
        expect(dm2.eventId).toBeNull();

        const dm3 = await rpc<DmAck>(c7, "get_or_create_dm", {
          p_user_id: u1.id,
        });
        expect(dm3.groupId).toBe(dm1.groupId);
        expect(dm3.created).toBe(false);
        expect(dm3.eventId).toBeNull();

        const snap = await rpc<GroupSnapshot>(c1, "get_group", {
          p_group_id: dm1.groupId,
        });
        const counterparty = snap.members.find((m) => m.userId === u7.id);
        expect(counterparty?.status).toBe("invited");
        expect(counterparty?.acceptedAt).toBeNull();
      });
    });

  },
);

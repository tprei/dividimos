import { describe, it, expect, beforeAll } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  createTestUsers,
  authenticateAs,
  createGroupWithMembers,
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

    let c1: SupabaseClient;
    let c2: SupabaseClient;
    let c3: SupabaseClient;

    beforeAll(async () => {
      const users = await createTestUsers(7);
      [u1, u2, u3, u4] = users;

      c1 = authenticateAs(u1);
      c2 = authenticateAs(u2);
      c3 = authenticateAs(u3);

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

  },
);

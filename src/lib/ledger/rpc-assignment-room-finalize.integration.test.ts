import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { ExpensePayload } from "@/types/ledger";
import { buildAssignmentExpense } from "@/lib/assignment-room-money";
import { importAeadKey } from "@/lib/e2ee/aead";
import { fromPgBytea } from "@/lib/e2ee/bytes";
import { openRoomBill } from "@/lib/e2ee/room-bill";
import type { AssignmentGroupTarget, AssignmentRoomView } from "@/types/assignment-room";
import {
  decodeAssignmentRoomView,
  decodeFinalizeAssignmentRoomResult,
  decodeRoomFinalizationParticipants,
  type FinalizeAssignmentRoomResult,
} from "@/lib/ledger/decode-assignment-room";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroupWithMembers,
  createTestUsers,
  expectRpcError,
  getBalances,
  registerTestKeys,
  rpcDecoded,
  testWraps,
  withPg,
  type TestUser,
  type TestWrap,
} from "@/test/integration-helpers";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { ActorProjection, E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

type Client = SupabaseClient<Database>;
type CreateArgs =
  Database["public"]["Functions"]["create_assignment_room"]["Args"];
type RoomView = AssignmentRoomView;

const HEADER = {
  title: "Conta em terços",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 1,
};
const ITEMS = [
  {
    description: "Prato compartilhado",
    quantityMilliunits: 1_000,
    unitPriceCents: 100,
    totalPriceCents: 100,
  },
];

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

function memberToken(): string {
  const random = crypto.randomUUID().replaceAll("-", "") + "AAAAAAAAAAA";
  return `armm1_${random}`;
}

function roomArgs(
  host: TestUser,
  groupTarget: Json = { kind: "new", name: "Conta compartilhada" },
  participants: Json[] = []
): CreateArgs {
  return {
    p_room_id: crypto.randomUUID(),
    p_group_target: groupTarget,
    p_header: HEADER,
    p_items: ITEMS,
    p_participants: [
      { id: crypto.randomUUID(), displayName: host.name, userId: host.id },
      ...participants,
    ],
    p_join_token: joinToken("A"),
  };
}

async function rpcRoom(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>
): Promise<RoomView> {
  return rpcDecoded(client, name, args, decodeAssignmentRoomView);
}

async function createRoom(client: Client, args: CreateArgs): Promise<RoomView> {
  return rpcRoom(client, "create_assignment_room", args);
}

async function claim(
  client: Client,
  roomId: string,
  memberTokenValue: string | null,
  itemId: string,
  participantId: string,
  expectedItemRevision: number,
  ticks: number
): Promise<RoomView> {
  return rpcRoom(client, "set_assignment_room_claim", {
    p_room_id: roomId,
    p_member_token: memberTokenValue,
    p_item_id: itemId,
    p_participant_id: participantId,
    p_expected_item_revision: expectedItemRevision,
    p_ticks: ticks,
  });
}

async function closeRoom(
  client: Client,
  roomId: string,
  expectedRevision: number
): Promise<RoomView> {
  return rpcRoom(client, "close_assignment_room", {
    p_room_id: roomId,
    p_expected_revision: expectedRevision,
  });
}

function expensePayload(view: RoomView, payerIndex = 0): ExpensePayload {
  if (view.role !== "host") {
    throw new Error("expected a host view to build the expense payload");
  }
  const built = buildAssignmentExpense(view, [
    { participantIndex: payerIndex, amountCents: 111 },
  ]);
  if (!built.ok) throw new Error(JSON.stringify(built.issue));
  return built.value;
}

async function finalize(
  client: Client,
  roomId: string,
  revision: number,
  payload: ExpensePayload
): Promise<FinalizeAssignmentRoomResult> {
  return rpcDecoded(
    client,
    "finalize_assignment_room",
    {
      p_room_id: roomId,
      p_expected_revision: revision,
      p_payload: payload,
    },
    decodeFinalizeAssignmentRoomResult
  );
}

describe.skipIf(!isIntegrationTestReady)(
  "assignment room finalization",
  () => {
    let host: TestUser;
    let selected: TestUser;
    let groupOwner: TestUser;
    let hostClient: Client;
    let selectedClient: Client;
    let groupOwnerClient: Client;
    let anonClient: Client;

    beforeAll(async () => {
      [host, selected, groupOwner] = await createTestUsers(3);
      hostClient = authenticateAs(host);
      selectedClient = authenticateAs(selected);
      groupOwnerClient = authenticateAs(groupOwner);
      anonClient = createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
    });

    /**
     * Host plus one signed-in participant who joined through the invitation,
     * each owning half of the only line, with the room closed for review.
     */
    async function closedAccountRoom(
      joiner: Client,
      groupTarget?: Json
    ): Promise<{ args: CreateArgs; closed: RoomView; joinedId: string }> {
      const token = memberToken();
      const args = roomArgs(host, groupTarget);
      const created = await createRoom(hostClient, args);
      const joined = await rpcRoom(joiner, "join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: token,
        p_display_name: "",
      });
      let current = await claim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        created.room.selfParticipantId,
        created.room.items[0].revision,
        60_000
      );
      current = await claim(
        joiner,
        args.p_room_id,
        token,
        current.room.items[0].id,
        joined.room.selfParticipantId,
        current.room.items[0].revision,
        60_000
      );
      return {
        args,
        joinedId: joined.room.selfParticipantId,
        closed: await closeRoom(
          hostClient,
          args.p_room_id,
          current.room.revision
        ),
      };
    }

    async function closedThreeWayRoom(
      groupTarget?: Json
    ): Promise<{ args: CreateArgs; closed: RoomView }> {
      const firstToken = memberToken();
      const secondToken = memberToken();
      const args = roomArgs(host, groupTarget);
      const created = await createRoom(hostClient, args);
      const first = await rpcRoom(anonClient, "join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: firstToken,
        p_display_name: "Bia",
      });
      const second = await rpcRoom(anonClient, "join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: secondToken,
        p_display_name: "Caio",
      });
      let current = await claim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        created.room.selfParticipantId,
        created.room.items[0].revision,
        40_000
      );
      current = await claim(
        anonClient,
        args.p_room_id,
        firstToken,
        current.room.items[0].id,
        first.room.selfParticipantId,
        current.room.items[0].revision,
        40_000
      );
      current = await claim(
        anonClient,
        args.p_room_id,
        secondToken,
        current.room.items[0].id,
        second.room.selfParticipantId,
        current.room.items[0].revision,
        40_000
      );
      return {
        args,
        closed: await closeRoom(
          hostClient,
          args.p_room_id,
          current.room.revision
        ),
      };
    }

    it("creates one exact expense and makes retry side-effect free", async () => {
      const { args, closed } = await closedThreeWayRoom();
      const payload = expensePayload(closed);
      expect(payload.itemAssignments).toEqual([
        { itemIndex: 0, participantIndex: 0, amountCents: 34 },
        { itemIndex: 0, participantIndex: 1, amountCents: 33 },
        { itemIndex: 0, participantIndex: 2, amountCents: 33 },
      ]);
      expect(payload.shares).toEqual([39, 36, 36]);

      const result = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        payload
      );
      expect(result.room.room.status).toBe("finalized");
      expect(result.ack.versionNo).toBe(1);
      const beforeRetry = await withPg(async (db) => {
        const rows = await db.query(
          "select " +
            "(select count(*) from public.expenses where client_id = $1)::int as expenses, " +
            "(select count(*) from public.guests where expense_id = $3)::int as guests, " +
            "(select count(*) from public.group_events where expense_id = $3 and kind = 'expense_created')::int as events, " +
            "(select count(*) from public.group_balances where group_id = $2 and kind = 'guest' and net_cents = -36)::int as guest_balances, " +
            "(select coalesce(sum(net_cents), 0) from public.group_balances where group_id = $2)::int as balance_sum",
          [args.p_room_id, result.ack.groupId, result.ack.expenseId]
        );
        return rows.rows[0];
      });
      expect(beforeRetry).toEqual({
        expenses: 1,
        guests: 2,
        events: 1,
        guest_balances: 2,
        balance_sum: 0,
      });

      const retry = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        payload
      );
      expect(retry.ack).toMatchObject({
        expenseId: result.ack.expenseId,
        groupId: result.ack.groupId,
        versionNo: 1,
        eventId: null,
      });
      const afterRetry = await withPg(async (db) => {
        const rows = await db.query(
          "select " +
            "(select count(*) from public.expenses where client_id = $1)::int as expenses, " +
            "(select count(*) from public.guests where expense_id = $2)::int as guests, " +
            "(select count(*) from public.group_events where expense_id = $2 and kind = 'expense_created')::int as events",
          [args.p_room_id, result.ack.expenseId]
        );
        return rows.rows[0];
      });
      expect(afterRetry).toEqual({ expenses: 1, guests: 2, events: 1 });
    });

    it("rolls back new groups for incomplete, stale, and forged rooms", async () => {
      const before = await withPg(async (db) => {
        const result = await db.query("select count(*)::int as count from public.groups");
        return result.rows[0].count as number;
      });
      const openArgs = roomArgs(host);
      const open = await createRoom(hostClient, openArgs);
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: openArgs.p_room_id,
            p_expected_revision: open.room.revision,
            p_payload: {},
          })
        )
      ).toContain("room_incomplete");

      const { args, closed } = await closedThreeWayRoom();
      const payload = expensePayload(closed);
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: args.p_room_id,
            p_expected_revision: closed.room.revision - 1,
            p_payload: payload,
          })
        )
      ).toContain("stale_version");
      const forged = { ...payload, shares: [38, 37, 36] };
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: args.p_room_id,
            p_expected_revision: closed.room.revision,
            p_payload: forged,
          })
        )
      ).toMatch(/invalid_payload|item_assignment_share_mismatch/);
      const after = await withPg(async (db) => {
        const result = await db.query("select count(*)::int as count from public.groups");
        return result.rows[0].count as number;
      });
      expect(after).toBe(before);
    });

    it("finalizes only with the icons the room stored", async () => {
      const args = { ...roomArgs(host), p_items: [{ ...ITEMS[0], icon: "caviar" }] };
      const created = await createRoom(hostClient, args);
      const claimed = await claim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        created.room.selfParticipantId,
        created.room.items[0].revision,
        120_000
      );
      const closed = await closeRoom(hostClient, args.p_room_id, claimed.room.revision);
      const payload = expensePayload(closed);
      expect(payload.items[0].icon).toBe("caviar");

      for (const items of [[{ ...ITEMS[0], icon: "meat" }], ITEMS]) {
        expect(
          await expectRpcError(
            hostClient.rpc("finalize_assignment_room", {
              p_room_id: args.p_room_id,
              p_expected_revision: closed.room.revision,
              p_payload: { ...payload, items },
            })
          )
        ).toContain("invalid_payload");
      }

      const result = await finalize(hostClient, args.p_room_id, closed.room.revision, payload);
      const stored = await withPg(async (db) => {
        const rows = await db.query(
          "select payload->'items' as items from public.expense_versions where expense_id = $1",
          [result.ack.expenseId]
        );
        return rows.rows[0].items;
      });
      expect(stored).toEqual([{ ...ITEMS[0], icon: "caviar" }]);
    });

    it("keeps an account share and invites that account into a new group", async () => {
      const { args, closed } = await closedAccountRoom(selectedClient);
      const result = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        expensePayload(closed)
      );

      const ledger = await withPg(async (db) => {
        const participants = await db.query<{ payload: Json }>(
          "select payload from public.expense_versions where expense_id = $1 order by version_no desc limit 1",
          [result.ack.expenseId]
        );
        const membership = await db.query<{ status: string }>(
          "select status from public.group_members where group_id = $1 and user_id = $2",
          [result.ack.groupId, selected.id]
        );
        const guests = await db.query<{ count: number }>(
          "select count(*)::int as count from public.guests where expense_id = $1",
          [result.ack.expenseId]
        );
        return {
          payload: participants.rows[0].payload as {
            participants: Array<{ kind: string; userId?: string }>;
          },
          membership: membership.rows[0]?.status ?? null,
          guests: guests.rows[0].count,
        };
      });

      expect(ledger.payload.participants).toEqual(
        expect.arrayContaining([{ kind: "user", userId: selected.id }])
      );
      expect(ledger.membership).toBe("invited");
      expect(ledger.guests).toBe(0);
    });

    it("joins a non-onboarded account as a guest and finalizes without inviting it", async () => {
      const [pending] = await createTestUsers(1, { onboarded: false });
      const pendingClient = authenticateAs(pending);
      const token = memberToken();
      const args = roomArgs(host);
      const created = await createRoom(hostClient, args);
      const joined = await rpcRoom(pendingClient, "join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: token,
        p_display_name: "",
      });

      const self = joined.room.participants.find(
        (participant) => participant.id === joined.room.selfParticipantId,
      );
      expect(self).toMatchObject({ displayName: pending.name, isGuest: true });

      let current = await claim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        created.room.selfParticipantId,
        created.room.items[0].revision,
        60_000
      );
      current = await claim(
        pendingClient,
        args.p_room_id,
        token,
        current.room.items[0].id,
        joined.room.selfParticipantId,
        current.room.items[0].revision,
        60_000
      );
      const closed = await closeRoom(
        hostClient,
        args.p_room_id,
        current.room.revision
      );
      const result = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        expensePayload(closed)
      );

      const ledger = await withPg(async (db) => {
        const participant = await db.query<{
          user_id: string | null;
          display_name: string;
        }>(
          "select user_id, display_name from public.assignment_room_participants where room_id = $1 and id = $2",
          [args.p_room_id, joined.room.selfParticipantId]
        );
        const versions = await db.query<{ payload: Json }>(
          "select payload from public.expense_versions where expense_id = $1 order by version_no desc limit 1",
          [result.ack.expenseId]
        );
        const memberships = await db.query<{ user_id: string; status: string }>(
          "select user_id, status from public.group_members where group_id = $1",
          [result.ack.groupId]
        );
        const guests = await db.query<{ count: number }>(
          "select count(*)::int as count from public.guests where expense_id = $1",
          [result.ack.expenseId]
        );
        return {
          participant: participant.rows[0] ?? null,
          payload: versions.rows[0].payload as {
            participants: Array<{
              kind: string;
              userId?: string;
              displayName?: string;
            }>;
          },
          memberships: memberships.rows,
          guests: guests.rows[0].count,
        };
      });

      expect(ledger.participant).toEqual({
        user_id: null,
        display_name: pending.name,
      });
      expect(ledger.payload.participants).toEqual([
        { kind: "user", userId: host.id },
        { kind: "guest", guestId: expect.any(String), displayName: pending.name },
      ]);
      expect(
        ledger.memberships.map((row) => row.user_id)
      ).toEqual([host.id]);
      expect(ledger.memberships[0].status).toBe("accepted");
      expect(ledger.guests).toBe(1);
    });

    it("invites a new account into an existing group and leaves members alone", async () => {
      const groupId = await createGroupWithMembers(
        host,
        [groupOwner],
        "Grupo com membro"
      );
      const { args, closed } = await closedAccountRoom(selectedClient, {
        kind: "existing",
        groupId,
      });
      const result = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        expensePayload(closed)
      );
      expect(result.ack.groupId).toBe(groupId);

      const membership = await withPg(async (db) => {
        const rows = await db.query<{ user_id: string; status: string }>(
          "select user_id, status from public.group_members where group_id = $1 order by user_id",
          [groupId]
        );
        const invitations = await db.query<{ count: number }>(
          "select count(*)::int as count from public.group_events where group_id = $1 and kind = 'member_invited' and subject_user_id = $2",
          [groupId, selected.id]
        );
        return { rows: rows.rows, invitations: invitations.rows[0].count };
      });
      const byUser = new Map(
        membership.rows.map((row) => [row.user_id, row.status])
      );
      expect(byUser.get(host.id)).toBe("accepted");
      expect(byUser.get(groupOwner.id)).toBe("accepted");
      expect(byUser.get(selected.id)).toBe("invited");
      expect(membership.invitations).toBe(1);
    });

    it("invites an account joiner into a keyringed group only with the joiner's wraps", async () => {
      const groupId = crypto.randomUUID();
      const created = await hostClient.rpc("create_group", {
        p_group_id: groupId,
        p_name: "Grupo com chaveiro",
        p_member_ids: [groupOwner.id],
        p_wraps: await testWraps([host, groupOwner], [1]),
      });
      expect(created.error).toBeNull();
      await registerTestKeys(selected);
      const { args, closed } = await closedAccountRoom(selectedClient, {
        kind: "existing",
        groupId,
      });
      const finalizeKeyed = (wraps: TestWrap[] | null) =>
        hostClient.rpc("finalize_assignment_room", {
          p_room_id: args.p_room_id,
          p_expected_revision: closed.room.revision,
          p_payload: expensePayload(closed),
          p_wraps: wraps,
        });

      expect(await expectRpcError(finalizeKeyed(null))).toContain("invalid_argument");
      expect(
        await expectRpcError(finalizeKeyed(await testWraps([groupOwner], [1])))
      ).toContain("invalid_argument");

      const finalized = await finalizeKeyed(await testWraps([selected], [1]));
      expect(finalized.error).toBeNull();
      const wraps = await withPg((db) =>
        db.query<{ recipient_id: string }>(
          "select recipient_id from public.keyring_wraps where group_id = $1 and recipient_id = $2",
          [groupId, selected.id]
        )
      );
      expect(wraps.rows).toHaveLength(1);
    });

    it("finalizes into a group without a keyring with null wraps", async () => {
      const groupId = await createGroupWithMembers(host, [], "Grupo sem chaveiro");
      const { args, closed } = await closedAccountRoom(selectedClient, {
        kind: "existing",
        groupId,
      });
      const finalized = await hostClient.rpc("finalize_assignment_room", {
        p_room_id: args.p_room_id,
        p_expected_revision: closed.room.revision,
        p_payload: expensePayload(closed),
        p_wraps: null,
      });
      expect(finalized.error).toBeNull();
    });

    it("rejects wraps that are not a list", async () => {
      const groupId = await createGroupWithMembers(host, [], "Grupo com lista");
      const { args, closed } = await closedAccountRoom(selectedClient, {
        kind: "existing",
        groupId,
      });
      const code = await expectRpcError(
        hostClient.rpc("finalize_assignment_room", {
          p_room_id: args.p_room_id,
          p_expected_revision: closed.room.revision,
          p_payload: expensePayload(closed),
          p_wraps: { epoch: 1 },
        })
      );
      expect(code).toContain("invalid_argument");
    });

    it("rolls back the invitation when the payload is forged", async () => {
      const groupId = await createGroupWithMembers(host, [], "Grupo intacto");
      const { args, closed } = await closedAccountRoom(selectedClient, {
        kind: "existing",
        groupId,
      });
      // The invitation loop runs before the payload comparison, so a payload
      // that demotes the account holder to a guest fails after those writes.
      const valid = expensePayload(closed);
      const forged: ExpensePayload = {
        ...valid,
        participants: valid.participants.map((ref, index) =>
          index === 1
            ? { kind: "guest", guestId: null, displayName: "Impostor" }
            : ref
        ),
      };
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: args.p_room_id,
            p_expected_revision: closed.room.revision,
            p_payload: forged,
          })
        )
      ).toContain("invalid_payload");

      const traces = await withPg(async (db) => {
        const result = await db.query<{
          members: number;
          events: number;
          expenses: number;
        }>(
          "select (select count(*)::int from public.group_members where group_id = $1 and user_id = $2) as members, " +
            "(select count(*)::int from public.group_events where group_id = $1 and subject_user_id = $2) as events, " +
            "(select count(*)::int from public.expenses where client_id = $3) as expenses",
          [groupId, selected.id, args.p_room_id]
        );
        return result.rows[0];
      });
      expect(traces).toEqual({ members: 0, events: 0, expenses: 0 });
    });

    it("adds no second invitation when a finalized room is retried", async () => {
      const groupId = await createGroupWithMembers(host, [], "Grupo repetido");
      const { args, closed } = await closedAccountRoom(selectedClient, {
        kind: "existing",
        groupId,
      });
      const payload = expensePayload(closed);
      const first = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        payload
      );
      const retry = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        payload
      );
      expect(retry.ack.expenseId).toBe(first.ack.expenseId);

      const counts = await withPg(async (db) => {
        const result = await db.query<{
          members: number;
          invitations: number;
          expenses: number;
        }>(
          "select (select count(*)::int from public.group_members where group_id = $1 and user_id = $2) as members, " +
            "(select count(*)::int from public.group_events where group_id = $1 and kind = 'member_invited' and subject_user_id = $2) as invitations, " +
            "(select count(*)::int from public.expenses where client_id = $3) as expenses",
          [groupId, selected.id, args.p_room_id]
        );
        return result.rows[0];
      });
      expect(counts).toEqual({ members: 1, invitations: 1, expenses: 1 });
    });

    it("recovers a closed room when a participant loses group access", async () => {
      const groupId = await createGroupWithMembers(
        groupOwner,
        [host, selected],
        "Grupo do dono"
      );
      const { args, closed, joinedId } = await closedAccountRoom(
        selectedClient,
        { kind: "existing", groupId }
      );

      // The group creator, who is not this room's host, revokes access after
      // the person already picked their items.
      await rpcDecoded(
        groupOwnerClient,
        "remove_member",
        {
          p_group_id: groupId,
          p_user_id: selected.id,
        },
        decodeMutationAck
      );
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: args.p_room_id,
            p_expected_revision: closed.room.revision,
            p_payload: expensePayload(closed),
          })
        )
      ).toContain("member_excluded");

      const corrected = await rpcRoom(
        hostClient,
        "remove_assignment_room_participant",
        {
          p_room_id: args.p_room_id,
          p_participant_id: joinedId,
          p_expected_revision: closed.room.revision,
          p_join_token: joinToken("Z"),
        }
      );
      expect(corrected.room.status).toBe("closed");
      const reassigned = await claim(
        hostClient,
        args.p_room_id,
        null,
        corrected.room.items[0].id,
        corrected.room.selfParticipantId,
        corrected.room.items[0].revision,
        120_000
      );
      const result = await finalize(
        hostClient,
        args.p_room_id,
        reassigned.room.revision,
        expensePayload(reassigned)
      );
      expect(result.ack.groupId).toBe(groupId);

      const aftermath = await withPg(async (db) => {
        const rows = await db.query<{ members: number; expenses: number }>(
          "select (select count(*)::int from public.group_members where group_id = $1 and user_id = $2) as members, " +
            "(select count(*)::int from public.expenses where client_id = $3) as expenses",
          [groupId, selected.id, args.p_room_id]
        );
        return rows.rows[0];
      });
      expect(aftermath).toEqual({ members: 0, expenses: 1 });
    });

    it("rejects removed host membership and a colliding expense client id", async () => {
      const groupId = await createGroupWithMembers(host, [], "Grupo existente");
      const groupTarget = { kind: "existing", groupId };
      const first = await closedThreeWayRoom(groupTarget);
      await withPg(async (db) => {
        await db.query(
          "delete from public.group_members where group_id = $1 and user_id = $2",
          [groupId, host.id]
        );
      });
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: first.args.p_room_id,
            p_expected_revision: first.closed.room.revision,
            p_payload: expensePayload(first.closed),
          })
        )
      ).toContain("not_a_member");

      const otherGroupId = await createGroupWithMembers(host, [], "Outro grupo");
      const second = await closedThreeWayRoom({
        kind: "existing",
        groupId: otherGroupId,
      });
      await rpcDecoded(
        hostClient,
        "create_expense",
        {
          p_client_id: second.args.p_room_id,
          p_group_id: otherGroupId,
          p_occurred_on: "2026-09-19",
          p_title: "Outra despesa",
          p_merchant_name: "",
          p_expense_type: "single_amount",
          p_total_cents: 1,
          p_service_fee_bps: 0,
          p_fixed_fee_cents: 0,
          p_payload: {
            items: [],
            participants: [{ kind: "user", userId: host.id }],
            shares: [1],
            payers: [{ participantIndex: 0, amountCents: 1 }],
            itemAssignments: null,
            splitMethod: "fixed",
          },
        },
        decodeMutationAck
      );
      expect(
        await expectRpcError(
          hostClient.rpc("finalize_assignment_room", {
            p_room_id: second.args.p_room_id,
            p_expected_revision: second.closed.room.revision,
            p_payload: expensePayload(second.closed),
          })
        )
      ).toContain("invalid_operation");
    });

    it("serializes finalization against a host correction", async () => {
      const { args, closed } = await closedThreeWayRoom();
      const payload = expensePayload(closed);
      const hostParticipant = closed.room.participants.find(
        (participant) => participant.ordinal === 0
      )!;
      const item = closed.room.items[0];
      const race = await forceLockContentionRace(
        process.env.SUPABASE_DB_URL!,
        {
          lockSql: "select id from public.assignment_rooms where id = $1 for update",
          lockParams: [args.p_room_id],
          queryContains: [
            "finalize_assignment_room",
            "set_assignment_room_claim",
          ],
          expectedRacers: 2,
        },
        async () =>
          Promise.all([
            hostClient.rpc("finalize_assignment_room", {
              p_room_id: args.p_room_id,
              p_expected_revision: closed.room.revision,
              p_payload: payload,
            }),
            hostClient.rpc("set_assignment_room_claim", {
              p_room_id: args.p_room_id,
              p_member_token: null as never,
              p_item_id: item.id,
              p_participant_id: hostParticipant.id,
              p_expected_item_revision: item.revision,
              p_ticks: 39_999,
            }),
          ])
      );
      expect(race.contention.observed).toBe(true);
      expect(race.result.filter((result) => result.error === null)).toHaveLength(1);
      const current = await rpcRoom(hostClient, "get_assignment_room", {
        p_room_id: args.p_room_id,
        p_member_token: null,
      });
      expect(["closed", "finalized"]).toContain(current.room.status);
      const expenseCount = await withPg(async (db) => {
        const result = await db.query(
          "select count(*)::int as count from public.expenses where client_id = $1",
          [args.p_room_id]
        );
        return result.rows[0].count as number;
      });
      expect(expenseCount).toBe(current.room.status === "finalized" ? 1 : 0);
    });

    function singleExpenseArgs(clientId: string, groupId: string, payer: TestUser) {
      return {
        p_client_id: clientId,
        p_group_id: groupId,
        p_occurred_on: "2026-09-19",
        p_title: "Despesa fora da sala",
        p_merchant_name: "",
        p_expense_type: "single_amount" as const,
        p_total_cents: 1000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_payload: {
          items: [],
          participants: [{ kind: "user", userId: payer.id }],
          shares: [1000],
          payers: [{ participantIndex: 0, amountCents: 1000 }],
          itemAssignments: null,
        },
      };
    }

    it("keeps room ids out of strangers' expense client ids", async () => {
      const strangerGroup = await createGroupWithMembers(
        selected,
        [],
        "Grupo do estranho"
      );
      const args = roomArgs(host);
      const created = await createRoom(hostClient, args);
      const strangerExpense = singleExpenseArgs(
        args.p_room_id,
        strangerGroup,
        selected
      );
      expect(
        await expectRpcError(
          selectedClient.rpc("create_expense", strangerExpense)
        )
      ).toContain("invalid_argument");

      const openControl = await selectedClient.rpc("create_expense", {
        ...strangerExpense,
        p_client_id: crypto.randomUUID(),
      });
      expect(openControl.error).toBeNull();

      const token = memberToken();
      const joined = await rpcRoom(selectedClient, "join_assignment_room", {
        p_room_id: args.p_room_id,
        p_join_token: args.p_join_token,
        p_member_token: token,
        p_display_name: "",
      });
      let current = await claim(
        hostClient,
        args.p_room_id,
        null,
        created.room.items[0].id,
        created.room.selfParticipantId,
        created.room.items[0].revision,
        60_000
      );
      current = await claim(
        selectedClient,
        args.p_room_id,
        token,
        current.room.items[0].id,
        joined.room.selfParticipantId,
        current.room.items[0].revision,
        60_000
      );
      const closed = await closeRoom(
        hostClient,
        args.p_room_id,
        current.room.revision
      );

      expect(
        await expectRpcError(
          selectedClient.rpc("create_expense", strangerExpense)
        )
      ).toContain("invalid_argument");

      const closedControl = await selectedClient.rpc("create_expense", {
        ...strangerExpense,
        p_client_id: crypto.randomUUID(),
      });
      expect(closedControl.error).toBeNull();

      const result = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        expensePayload(closed)
      );
      expect(result.room.room.status).toBe("finalized");
      const expenses = await withPg(async (db) => {
        const rows = await db.query(
          "select count(*)::int as count from public.expenses where client_id = $1",
          [args.p_room_id]
        );
        return rows.rows[0].count as number;
      });
      expect(expenses).toBe(1);
    });

    it("rolls back create_expense_with_group for a room id client", async () => {
      const args = roomArgs(host);
      await createRoom(hostClient, args);
      const ghostArgs = {
        p_client_id: args.p_room_id,
        p_group_name: "Grupo fantasma",
        p_member_ids: [],
        p_occurred_on: "2026-09-19",
        p_title: "Despesa fora da sala",
        p_merchant_name: "",
        p_expense_type: "single_amount" as const,
        p_total_cents: 1000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_payload: {
          items: [],
          participants: [{ kind: "user", userId: selected.id }],
          shares: [1000],
          payers: [{ participantIndex: 0, amountCents: 1000 }],
          itemAssignments: null,
        },
      };
      const groupsBefore = await withPg(async (db) => {
        const rows = await db.query(
          "select count(*)::int as count from public.groups where creator_id = $1",
          [selected.id]
        );
        return rows.rows[0].count as number;
      });
      expect(
        await expectRpcError(
          selectedClient.rpc("create_expense_with_group", ghostArgs)
        )
      ).toContain("invalid_argument");
      const groupsAfter = await withPg(async (db) => {
        const rows = await db.query(
          "select count(*)::int as count from public.groups where creator_id = $1",
          [selected.id]
        );
        return rows.rows[0].count as number;
      });
      expect(groupsAfter).toBe(groupsBefore);
      const control = await selectedClient.rpc("create_expense_with_group", {
        ...ghostArgs,
        p_client_id: crypto.randomUUID(),
      });
      expect(control.error).toBeNull();
      const groupsWithControl = await withPg(async (db) => {
        const rows = await db.query(
          "select count(*)::int as count from public.groups where creator_id = $1",
          [selected.id]
        );
        return rows.rows[0].count as number;
      });
      expect(groupsWithControl).toBe(groupsBefore + 1);
    });

    it("refuses the host reusing an open room id as an expense client id", async () => {
      const ownGroup = await createGroupWithMembers(host, [], "Grupo do anfitrião");
      const args = roomArgs(host);
      await createRoom(hostClient, args);
      expect(
        await expectRpcError(
          hostClient.rpc(
            "create_expense",
            singleExpenseArgs(args.p_room_id, ownGroup, host)
          )
        )
      ).toContain("invalid_argument");
      const expenses = await withPg(async (db) => {
        const rows = await db.query(
          "select count(*)::int as count from public.expenses where client_id = $1",
          [args.p_room_id]
        );
        return rows.rows[0].count as number;
      });
      expect(expenses).toBe(0);
      const control = await hostClient.rpc(
        "create_expense",
        singleExpenseArgs(crypto.randomUUID(), ownGroup, host)
      );
      expect(control.error).toBeNull();
    });

    it("keeps the room bill active when the invited joiner declines", async () => {
      const groupId = await createGroupWithMembers(host, [selected], "Grupo da sala");
      const [stranger] = await createTestUsers(1);
      const strangerClient = authenticateAs(stranger);
      const { args, closed } = await closedAccountRoom(strangerClient, {
        kind: "existing",
        groupId,
      });
      const result = await finalize(
        hostClient,
        args.p_room_id,
        closed.room.revision,
        expensePayload(closed)
      );
      expect(result.ack.groupId).toBe(groupId);

      const decline = await strangerClient.rpc("decline_invitation", { p_group_id: groupId });
      expect(decline.error).toBeNull();

      const after = await withPg(async (db) => {
        const expense = (
          await db.query<{
            status: string; current_version_no: number; declined_user_ids: string[];
          }>(
            "select status, current_version_no, declined_user_ids from public.expenses where client_id = $1",
            [args.p_room_id]
          )
        ).rows[0];
        const memberships = (
          await db.query<{ count: number }>(
            "select count(*)::int as count from public.group_members where group_id = $1 and user_id = $2",
            [groupId, stranger.id]
          )
        ).rows[0].count;
        const participants = (
          await db.query<{ kind: string; user_id: string | null; share_cents: number; paid_cents: number }>(
            "select kind, user_id, share_cents::int, paid_cents::int from public.current_expense_participants where expense_id = $1 order by participant_index",
            [result.ack.expenseId]
          )
        ).rows;
        const payload = (
          await db.query<{
            payload: { participants: Array<{ kind: string; userId?: string; displayName?: string }> };
          }>(
            "select payload from public.expense_versions where expense_id = $1 order by version_no desc limit 1",
            [result.ack.expenseId]
          )
        ).rows[0]?.payload;
        return { expense, payload, memberships, ledgerRows: participants };
      });
      expect(after.expense.status).toBe("active");
      expect(after.expense.current_version_no).toBe(1);
      expect(after.expense.declined_user_ids).toEqual([]);
      expect(after.memberships).toBe(0);
      expect(
        after.payload.participants.some((p) => p.kind === "user" && p.userId === host.id)
      ).toBe(true);
      const strangerSlot = after.payload.participants.find(
        (p) => p.kind === "user" && p.userId === stranger.id
      );
      expect(strangerSlot).toBeDefined();

      const strangerLedgerRow = after.ledgerRows.find((row) => row.user_id === stranger.id);
      expect(strangerLedgerRow).toBeDefined();
      const balances = await getBalances(groupId);
      expect(balances.reduce((sum, row) => sum + row.net_cents, 0)).toBe(0);
      const strangerBalance = balances.find(
        (row) => row.kind === "user" && row.participant_id === stranger.id
      );
      expect(strangerBalance?.net_cents).toBe(
        -(strangerLedgerRow!.share_cents - strangerLedgerRow!.paid_cents)
      );
      const hostLedgerRow = after.ledgerRows.find((row) => row.user_id === host.id);
      const hostBalance = balances.find(
        (row) => row.kind === "user" && row.participant_id === host.id
      );
      expect(hostBalance?.net_cents).toBe(hostLedgerRow!.paid_cents - hostLedgerRow!.share_cents);

      const roomExpenseId = result.ack.expenseId!;
      const stored = (
        await withPg(async (db) =>
          db.query<{
            p_expense_type: "itemized" | "single_amount";
            p_total_cents: number;
            p_service_fee_bps: number;
            p_fixed_fee_cents: number;
            p_payload: Json;
          }>(
            "select ev.expense_type as \"p_expense_type\", ev.total_cents as \"p_total_cents\", " +
              "ev.service_fee_bps as \"p_service_fee_bps\", ev.fixed_fee_cents as \"p_fixed_fee_cents\", ev.payload as \"p_payload\" " +
              "from public.expenses e join public.expense_versions ev " +
              "on ev.expense_id = e.id and ev.version_no = e.current_version_no where e.id = $1",
            [roomExpenseId]
          )
        )
      ).rows[0]!;
      const editAck = await rpcDecoded(
        hostClient,
        "edit_expense",
        {
          p_expense_id: roomExpenseId,
          p_expected_version_no: 1,
          p_occurred_on: "2026-09-19",
          p_title: "Conta da sala revisada",
          p_merchant_name: "",
          ...stored,
        },
        decodeMutationAck
      );
      expect(editAck.expenseId).toBe(roomExpenseId);
      const afterEdit = (
        await withPg(async (db) =>
          db.query<{ title: string; version_no: number }>(
            "select ev.title, e.current_version_no as version_no from public.expenses e " +
              "join public.expense_versions ev on ev.expense_id = e.id and ev.version_no = e.current_version_no " +
              "where e.id = $1",
            [roomExpenseId]
          )
        )
      ).rows[0]!;
      expect(afterEdit.title).toBe("Conta da sala revisada");
      expect(afterEdit.version_no).toBe(2);
    });
  }
);

const NEW_TARGET: AssignmentGroupTarget = { kind: "new", name: "Conta compartilhada" };
const HOST_PAYS = [{ participantIndex: 0, amountCents: 111 }];

function nets({ balances }: ActorProjection): Map<string, number> {
  return new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]));
}

function guestIds(bindings: ReadonlyArray<{ kind: string; participantId: string }>): string[] {
  return bindings.flatMap(({ kind, participantId }) => (kind === "guest" ? [participantId] : []));
}

async function ledgerTrace(roomId: string) {
  const { rows } = await withPg((db) => db.query<{ expenses: number; versions: number; guests: number; created: number }>(
    `select (select count(*)::int from public.ledger_expenses where client_id = $1) as expenses,
            (select count(*)::int from public.ledger_expense_versions where expense_id = $1) as versions,
            (select count(*)::int from public.ledger_guests where created_in_expense_id = $1) as guests,
            (select count(*)::int from public.group_events where ledger_expense_id = $1 and kind = 'expense_created') as created`,
    [roomId]));
  return rows[0];
}

async function invitationTrace(groupId: string, userId: string, roomId: string) {
  const { rows } = await withPg((db) => db.query<{ members: number; invitations: number; expenses: number }>(
    `select (select count(*)::int from public.group_members where group_id = $1 and user_id = $2) as members,
            (select count(*)::int from public.group_events
              where group_id = $1 and kind = 'member_invited' and subject_user_id = $2) as invitations,
            (select count(*)::int from public.ledger_expenses where client_id = $3) as expenses`,
    [groupId, userId, roomId]));
  return rows[0];
}

async function memberStatuses(groupId: string): Promise<Map<string, string>> {
  const { rows } = await withPg((db) => db.query<{ user_id: string; status: string }>(
    "select user_id, status::text from public.group_members where group_id = $1", [groupId]));
  return new Map(rows.map(({ user_id, status }) => [user_id, status]));
}

async function groupRows(groupId: string): Promise<number> {
  const { rows } = await withPg((db) => db.query<{ count: number }>(
    "select count(*)::int as count from public.groups where id = $1", [groupId]));
  return rows[0].count;
}

async function threeWayRoom(host: E2eeActor, hostName: string, groupTarget: AssignmentGroupTarget) {
  const room = await openActorRoom(host, { hostName, groupTarget, header: HEADER, items: ITEMS });
  const anon = anonymousVisitor();
  const guests = [await room.join(anon, "Bia"), await room.join(anon, "Caio")];
  await room.claim(0, [room.hostParticipantId, ...guests.map(({ participantId }) => participantId)]
    .map((participantId) => ({ participantId, ticks: 40_000 })));
  return { room, closed: await room.close() };
}

async function accountRoom(host: E2eeActor, hostName: string, joiner: E2eeActor, groupTarget: AssignmentGroupTarget) {
  const room = await openActorRoom(host, { hostName, groupTarget, header: HEADER, items: ITEMS });
  const joined = await room.join(joiner.client);
  await room.claim(0, [
    { participantId: room.hostParticipantId, ticks: 60_000 },
    { participantId: joined.participantId, ticks: 60_000 },
  ]);
  return { room, joined, closed: await room.close() };
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room finalization", () => {
  it("creates one exact expense and makes retry side-effect free", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const { room, closed } = await threeWayRoom(host, ana.name, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    expect(prepared.payload.itemAssignments).toEqual([
      { itemIndex: 0, participantIndex: 0, amountCents: 34 },
      { itemIndex: 0, participantIndex: 1, amountCents: 33 },
      { itemIndex: 0, participantIndex: 2, amountCents: 33 },
    ]);
    expect(prepared.money.shares).toEqual([39, 36, 36]);

    const { room: finalized, ack } = await prepared.send();
    expect(finalized.room.status).toBe("finalized");
    expect(ack).toMatchObject({ groupId: prepared.groupId, expenseId: room.roomId, versionNo: 1, eventId: expect.any(Number) });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
    expect(nets(await expectActorsAgree([host], prepared.groupId))).toEqual(new Map([
      [ana.id, 72], ...guestIds(prepared.bindings).map((guestId): [string, number] => [guestId, -36]),
    ]));

    expect(await prepared.send()).toMatchObject({ ack: { ...ack, eventId: null } });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
  });

  it("rolls back the new keyed group for incomplete, stale and forged finalizations", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const open = await openActorRoom(host, { hostName: ana.name, groupTarget: NEW_TARGET, header: HEADER, items: ITEMS });
    await expect(host.prepareRoomFinalize({ view: open.opened, roomKey: open.roomKey, payers: HOST_PAYS }))
      .rejects.toMatchObject({ code: "room_incomplete" });

    const { room, closed } = await threeWayRoom(host, ana.name, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const { args, bindings, guestKeyring } = prepared;
    const refusals: Array<[typeof args, string]> = [
      [{ ...args, p_expected_revision: closed.room.revision - 1 }, "stale_version"],
      [{ ...args, p_bindings: bindings.map((binding) =>
        binding.kind === "guest" ? { ...binding, participantId: crypto.randomUUID() } : binding) }, "invalid_argument"],
      [{ ...args, p_guest_keyring: guestKeyring && { ...guestKeyring, epoch: 2 } }, "stale_epoch"],
    ];
    for (const [variant, code] of refusals) {
      expect(await expectRpcError(host.client.rpc("finalize_assignment_room", variant))).toBe(code);
    }
    const corrected = await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 39_999 }]);
    expect(corrected.room.status).toBe("closed");
    expect(await expectRpcError(host.client.rpc("finalize_assignment_room", {
      ...args, p_expected_revision: corrected.room.revision,
    }))).toBe("room_incomplete");

    expect(await groupRows(prepared.groupId)).toBe(0);
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 0, versions: 0, guests: 0, created: 0 });
  });

  it("finalizes with the icons the room stored", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const stored = [{ ...ITEMS[0], icon: "caviar" }];
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: NEW_TARGET, header: HEADER, items: stored });
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    const prepared = await host.prepareRoomFinalize({ view: await room.close(), roomKey: room.roomKey, payers: HOST_PAYS });
    expect(prepared.content.items.map(({ icon }) => icon)).toEqual(["caviar"]);
    expect(prepared.bill.items).toEqual(stored);

    await prepared.send();
    expect((await host.history(room.roomId)).contents.get(1)?.items.map(({ icon }) => icon)).toEqual(["caviar"]);
    const { billCt } = await host.roomLedgerCompletion({ roomId: room.roomId });
    expect((await openRoomBill({
      roomId: room.roomId, key: await importAeadKey(room.roomKey), versionNo: 1, lifecycle: "active", ct: fromPgBytea(billCt),
    })).bill.items).toEqual(stored);
  });

  it("keeps an account share and invites that account into a new keyed group", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    expect(prepared.money.participants).toEqual([{ kind: "user", userId: ana.id }, { kind: "user", userId: carla.id }]);

    const { ack } = await prepared.send();
    expect(await memberStatuses(ack.groupId)).toEqual(new Map([[ana.id, "accepted"], [carla.id, "invited"]]));
    expect(await invitationTrace(ack.groupId, carla.id, room.roomId)).toEqual({ members: 1, invitations: 1, expenses: 1 });
    expect(await ledgerTrace(room.roomId)).toMatchObject({ guests: 0 });
    expect(nets(await expectActorsAgree([host, joiner], ack.groupId))).toEqual(new Map([[ana.id, 55], [carla.id, -55]]));
  });

  it("joins a non-onboarded account as a guest and finalizes without inviting it", async () => {
    const [ana] = await createTestUsers(1);
    const [pending] = await createTestUsers(1, { onboarded: false });
    const host = await createE2eeActor(ana);
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: NEW_TARGET, header: HEADER, items: ITEMS });
    const joined = await room.join(authenticateAs(pending));
    expect(room.snapshot().participants.find(({ id }) => id === joined.participantId))
      .toMatchObject({ displayName: pending.name, isGuest: true });
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: joined.participantId, ticks: 60_000 },
    ]);
    const prepared = await host.prepareRoomFinalize({ view: await room.close(), roomKey: room.roomKey, payers: HOST_PAYS });
    const [guestId] = guestIds(prepared.bindings);
    expect(prepared.money.participants).toEqual([
      { kind: "user", userId: ana.id }, { kind: "guest", guestId, displayName: pending.name },
    ]);

    const { ack } = await prepared.send();
    expect(await memberStatuses(ack.groupId)).toEqual(new Map([[ana.id, "accepted"]]));
    const { rows } = await withPg((db) => db.query(
      "select user_id, display_name, ledger_guest_id from public.assignment_room_participants where room_id = $1 and id = $2",
      [room.roomId, joined.participantId]));
    expect(rows).toEqual([{ user_id: null, display_name: pending.name, ledger_guest_id: guestId }]);
    expect(nets(await expectActorsAgree([host], ack.groupId))).toEqual(new Map([[ana.id, 55], [guestId, -55]]));
  });

  it("invites a new account into an existing keyed group and leaves members alone", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const { ack } = await (await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS })).send();

    expect(ack.groupId).toBe(groupId);
    expect(await memberStatuses(groupId)).toEqual(new Map([[ana.id, "accepted"], [bruno.id, "accepted"], [carla.id, "invited"]]));
    expect(await invitationTrace(groupId, carla.id, room.roomId)).toEqual({ members: 1, invitations: 1, expenses: 1 });
    expect(nets(await expectActorsAgree([host, member, joiner], groupId))).toEqual(new Map([[ana.id, 55], [carla.id, -55]]));
  });

  it("invites an account joiner only with the joiner's wraps", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });

    for (const wraps of [[], await host.wrapEpochs(groupId, [member.publicKey()])]) {
      expect(await expectRpcError(host.client.rpc("finalize_assignment_room", { ...prepared.args, p_invitee_wraps: wraps })))
        .toBe("invalid_argument");
    }
    expect(await invitationTrace(groupId, carla.id, room.roomId)).toEqual({ members: 0, invitations: 0, expenses: 0 });

    await prepared.send();
    const { rows } = await withPg((db) => db.query(
      "select epoch, recipient_generation from public.keyring_wraps where group_id = $1 and recipient_id = $2", [groupId, carla.id]));
    expect(rows).toEqual([{ epoch: 1, recipient_generation: joiner.publicKey().generation }]);
  });

  it("rejects invitee wraps that are not a list", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });

    expect(await expectRpcError(host.client.rpc("finalize_assignment_room", { ...prepared.args, p_invitee_wraps: { epoch: 1 } })))
      .toBe("invalid_argument");
  });

  it("rolls back the invitation when the bindings are forged or the signed version is refused", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const demoted = prepared.bindings.map((binding) => binding.participantId === carla.id
      ? { roomParticipantId: binding.roomParticipantId, kind: "guest", participantId: crypto.randomUUID() }
      : binding);

    expect(await expectRpcError(host.client.rpc("finalize_assignment_room", { ...prepared.args, p_bindings: demoted })))
      .toBe("stale_version");
    expect(await expectRpcError(host.client.rpc("finalize_assignment_room", {
      ...prepared.args, p_ledger: { ...prepared.ledger, p_epoch: 2 },
    }))).toBe("stale_epoch");
    expect(await invitationTrace(groupId, carla.id, room.roomId)).toEqual({ members: 0, invitations: 0, expenses: 0 });
  });

  it("adds no second invitation when a finalized room is retried", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const { ack } = await prepared.send();

    expect(await prepared.send()).toMatchObject({ ack: { ...ack, eventId: null } });
    expect(await invitationTrace(groupId, carla.id, room.roomId)).toEqual({ members: 1, invitations: 1, expenses: 1 });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 0, created: 1 });
  });

  it("recovers a closed room when a participant loses group access", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: bruno, accepted: [ana, carla] });
    const [host, owner, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, joined, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    expect((await owner.client.rpc("remove_member", { p_group_id: groupId, p_user_id: carla.id })).error).toBeNull();

    await expect(prepared.send()).rejects.toMatchObject({ code: "stale_version" });
    const routes = actorRpcValue(await host.client.rpc("get_room_finalization_participants", {
      p_room_id: room.roomId, p_expected_revision: closed.room.revision,
    }), decodeRoomFinalizationParticipants);
    expect(routes).toContainEqual({ roomParticipantId: joined.participantId, userId: null });

    const corrected = room.track(actorRpcValue(await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: room.roomId, p_participant_id: joined.participantId, p_expected_revision: closed.room.revision,
      p_join_token: joinToken("Z"),
    }), decodeAssignmentRoomView));
    expect(corrected.room.status).toBe("closed");
    const reassigned = await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    const stale = await host.prepareRoomFinalize({ view: reassigned, roomKey: room.roomKey, payers: HOST_PAYS });
    await expect(stale.send()).rejects.toMatchObject({ code: "epoch_rotation_required" });
    expect(await host.rotate(groupId)).toBe(2);

    const { ack } = await (await host.prepareRoomFinalize({ view: reassigned, roomKey: room.roomKey, payers: HOST_PAYS })).send();
    expect(ack.groupId).toBe(groupId);
    expect(await invitationTrace(groupId, carla.id, room.roomId)).toMatchObject({ members: 0, expenses: 1 });
    expect((await expectActorsAgree([host, owner], groupId)).expenses)
      .toEqual([expect.objectContaining({ expenseId: room.roomId, versionNo: 1, lifecycle: "active" })]);
  });

  it("refuses a host removed from the group and keeps the room id out of ordinary expenses", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const first = await threeWayRoom(host, ana.name, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: first.closed, roomKey: first.room.roomKey, payers: HOST_PAYS });
    await withPg((db) => db.query("delete from public.group_members where group_id = $1 and user_id = $2", [groupId, ana.id]));
    await expect(prepared.send()).rejects.toMatchObject({ code: "not_a_member" });

    const otherGroupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const second = await threeWayRoom(host, ana.name, { kind: "existing", groupId: otherGroupId });
    const colliding = await host.prepareExpense({
      ...lunchExpense(otherGroupId, [ana.id]), expenseId: second.room.roomId, clientId: second.room.roomId,
    });
    await expect(colliding.send()).rejects.toMatchObject({ code: "invalid_argument" });
    const { ack } = await (await host.prepareRoomFinalize({
      view: second.closed, roomKey: second.room.roomKey, payers: HOST_PAYS,
    })).send();
    expect(ack).toMatchObject({ groupId: otherGroupId, expenseId: second.room.roomId });
    expect(await ledgerTrace(second.room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
  });

  it("serializes finalization against a host correction", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const { room, closed } = await threeWayRoom(host, ana.name, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const [item] = closed.room.items;

    const race = await forceLockContentionRace(process.env.SUPABASE_DB_URL ?? "", {
      lockSql: "select id from public.assignment_rooms where id = $1 for update",
      lockParams: [room.roomId],
      queryContains: ["finalize_assignment_room", "set_assignment_room_item_claims"],
      expectedRacers: 2,
    }, () => Promise.allSettled([
      prepared.send(),
      host.client.rpc("set_assignment_room_item_claims", {
        p_room_id: room.roomId, p_item_id: item.id, p_expected_item_revision: item.revision,
        p_claims: [{ participantId: room.hostParticipantId, ticks: 39_999 }],
      }),
    ]));

    expect(race.contention.observed).toBe(true);
    const [finalize, correction] = race.result;
    if (correction.status === "rejected") throw correction.reason;
    const finalizeWon = finalize.status === "fulfilled";
    expect(correction.value.error === null).toBe(!finalizeWon);
    if (finalizeWon) {
      expect(correction.value.error?.message).toBe("room_closed");
      expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
      expect(nets(await expectActorsAgree([host], prepared.groupId))).toEqual(new Map([
        [ana.id, 72], ...guestIds(prepared.bindings).map((guestId): [string, number] => [guestId, -36]),
      ]));
      return;
    }
    expect(finalize).toMatchObject({ status: "rejected", reason: { code: "room_incomplete" } });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 0, versions: 0, guests: 0, created: 0 });
    expect(await groupRows(prepared.groupId)).toBe(0);
  });

  it("keeps room ids out of strangers' expense ids while the room is open and closed", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, stranger] = await Promise.all([ana, carla].map(createE2eeActor));
    const strangerGroup = await createKeyedGroup({ owner: carla, accepted: [] });
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: NEW_TARGET, header: HEADER, items: ITEMS });
    async function expectReserved() {
      for (const ids of [
        { expenseId: room.roomId, clientId: crypto.randomUUID() },
        { expenseId: crypto.randomUUID(), clientId: room.roomId },
      ]) {
        const reuse = await stranger.prepareExpense({ ...lunchExpense(strangerGroup, [carla.id]), ...ids });
        await expect(reuse.send()).rejects.toMatchObject({ code: "invalid_argument" });
      }
      expect(await stranger.createExpense(lunchExpense(strangerGroup, [carla.id]))).toMatchObject({ versionNo: 1 });
    }

    await expectReserved();
    const joined = await room.join(stranger.client);
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: joined.participantId, ticks: 60_000 },
    ]);
    const closed = await room.close();
    await expectReserved();
    const { room: finalized } = await (await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS })).send();
    expect(finalized.room.status).toBe("finalized");
    expect(await ledgerTrace(room.roomId)).toMatchObject({ expenses: 1, versions: 1 });
  });

  it("refuses the host reusing an open room id as an expense id", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: NEW_TARGET, header: HEADER, items: ITEMS });

    const reuse = await host.prepareExpense({ ...lunchExpense(groupId, [ana.id]), clientId: room.roomId });
    await expect(reuse.send()).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await ledgerTrace(room.roomId)).toMatchObject({ expenses: 0 });
    expect(await host.createExpense(lunchExpense(groupId, [ana.id]))).toMatchObject({ versionNo: 1 });
  });

  it("leaves a new keyed group without an expense when its first expense reuses a room id", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, owner] = await Promise.all([ana, carla].map(createE2eeActor));
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: NEW_TARGET, header: HEADER, items: ITEMS });
    const groupId = await createKeyedGroup({ owner: carla, accepted: [] });
    const first = { ...lunchExpense(groupId, [carla.id]), clientId: room.roomId };

    await expect((await owner.prepareExpense(first)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await groupRows(groupId)).toBe(1);
    expect((await expectActorsAgree([owner], groupId)).expenses).toEqual([]);
    expect(await ledgerTrace(room.roomId)).toMatchObject({ expenses: 0 });
    expect(await owner.createExpense({ ...first, clientId: crypto.randomUUID() })).toMatchObject({ versionNo: 1 });
  });

  it("keeps the signed room bill when the invited joiner declines", async () => {
    const [ana, bruno, dave] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, stranger] = await Promise.all([ana, bruno, dave].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, stranger, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    await prepared.send();

    expect((await stranger.client.rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
    expect(await memberStatuses(groupId)).toEqual(new Map([[ana.id, "accepted"], [bruno.id, "accepted"]]));
    const projection = await expectActorsAgree([host, member], groupId);
    expect(projection.expenses).toEqual([expect.objectContaining({ expenseId: room.roomId, versionNo: 1, lifecycle: "active" })]);
    expect(nets(projection)).toEqual(new Map([[ana.id, 55], [dave.id, -55]]));

    expect(await host.rotate(groupId)).toBe(2);
    const title = "Conta da sala revisada";
    const retitle = await host.prepareRoomVersion({
      roomId: room.roomId, roomKey: room.roomKey, participantIndexes: prepared.participantIndexes,
      bill: { ...prepared.bill, title },
      write: { kind: "edit", input: {
        groupId, expenseId: room.roomId, expectedVersionNo: 1, header: { ...prepared.header, title }, payload: prepared.payload,
      } },
    });
    expect(await retitle.send()).toMatchObject({ expenseId: room.roomId, versionNo: 2 });
    const edited = await expectActorsAgree([host, member], groupId);
    expect(edited.expenses).toEqual([expect.objectContaining({ expenseId: room.roomId, versionNo: 2, lifecycle: "active" })]);
    expect(nets(edited)).toEqual(new Map([[ana.id, 55], [dave.id, -55]]));
    expect((await host.history(room.roomId)).contents.get(2)?.title).toBe(title);
  });
});

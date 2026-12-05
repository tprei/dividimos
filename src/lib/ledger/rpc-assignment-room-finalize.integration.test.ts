import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { ExpensePayload } from "@/types/ledger";
import { buildAssignmentExpense } from "@/lib/assignment-room-money";
import type { AssignmentRoomView } from "@/types/assignment-room";
import {
  decodeAssignmentRoomView,
  decodeFinalizeAssignmentRoomResult,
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
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";
import type { AssignmentGroupTarget } from "@/types/assignment-room";
import type { ActorProjection, E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";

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
    assertLedgerInvariantsAfterEach();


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
  }
);

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room finalization", () => {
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

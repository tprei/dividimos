import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady, adminClient, unregisterTestUser } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUser,
  createTestUsers,
  decodeRpcData,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import type { E2eeActor } from "@/test/e2ee-actor";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import type { CreateRoomInput } from "@/rooms/domain/room";

type Client = SupabaseClient<Database>;
type Participants = CreateRoomInput["participants"];

const header = {
  title: "Almoço",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
  discountCents: 0,
};

const items: CreateRoomInput["items"] = [
  {
    description: "Prato",
    quantityMilliunits: 1_000,
    unitPriceCents: 2_500,
    totalPriceCents: 2_500,
    splitMode: "per_unit",
  },
];

function joinToken(fill = "A"): string {
  return `armj1_${fill.repeat(43)}`;
}

function participants(host: TestUser, extra: Participants = []): Participants {
  return [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }, ...extra];
}

function prepareRoom(actor: E2eeActor, host: TestUser, overrides: Partial<CreateRoomInput> = {}) {
  return prepareActorKeyedRoom(actor, {
    groupTarget: { kind: "new", name: "Viagem" },
    header,
    items,
    participants: participants(host),
    ...overrides,
  });
}

describe.skipIf(!isIntegrationTestReady)("assignment room storage RPCs", () => {
  let host: TestUser;
  let outsider: TestUser;
  let hostActor: E2eeActor;
  let hostClient: Client;
  let outsiderClient: Client;
  let anonClient: Client;

  beforeAll(async () => {
    [host, outsider] = await createTestUsers(2);
    hostActor = await createE2eeActor(host);
    hostClient = authenticateAs(host);
    outsiderClient = authenticateAs(outsider);
    anonClient = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });

  it("requires authentication and the strict armj1 token shape", async () => {
    const room = await prepareRoom(hostActor, host);
    expect(await expectRpcError(anonClient.rpc("create_assignment_room", room.args))).toMatch(
      /permission denied|unauthenticated/i,
    );

    for (const token of ["A".repeat(43), "armj1_short", `armj1_${"+".repeat(43)}`]) {
      const error = await expectRpcError(
        hostClient.rpc("create_assignment_room", {
          ...room.args,
          p_join_token: token,
        }),
      );
      expect(error).toContain("invalid_argument");
    }
  });

  it("opens a one-person room without writing any ledger facts", async () => {
    const room = await prepareRoom(hostActor, host);
    const before = await ledgerCounts(host.id);

    const { view } = await room.send();

    expect(view).toMatchObject({
      role: "host",
      room: {
        id: room.roomId,
        revision: 1,
        status: "open",
        title: "Almoço",
        totalCents: 2_850,
        claims: [],
      },
      groupTarget: { kind: "new", name: "Viagem" },
    });
    expect(view.room).not.toHaveProperty("currentBill");
    expect(view.room.topic).toMatch(new RegExp(`^assignment:${room.roomId}:[A-Za-z0-9_-]{43}$`));
    expect(view.room.items).toHaveLength(1);
    expect(view.room.items[0]).toMatchObject({
      ordinal: 0,
      revision: 1,
      totalPriceCents: 2_500,
    });
    expect(view.room.participants).toHaveLength(1);
    expect(view.room.participants[0]).toMatchObject({
      ordinal: 0,
      displayName: host.name,
      isGuest: false,
      removed: false,
    });

    expect(await ledgerCounts(host.id)).toEqual(before);
    const {
      rows: [claims],
    } = await withPg((db) =>
      db.query<{ count: number }>("select count(*)::int from public.assignment_room_claims where room_id = $1", [
        room.roomId,
      ]),
    );
    expect(claims.count).toBe(0);
  });

  it("exposes no room completion or bill breakdown read functions", async () => {
    const retired = await withPg(async (db) => {
      const result = await db.query(
        `select to_regprocedure('public.get_assignment_room_completion(uuid,text)') is null as completion_gone,
                to_regprocedure('public.assignment_room_bill_breakdown(uuid)') is null as breakdown_gone`,
      );
      return result.rows[0];
    });
    expect(retired).toEqual({ completion_gone: true, breakdown_gone: true });
  });

  it("is idempotent only for identical immutable input and the same join secret", async () => {
    const room = await prepareRoom(hostActor, host, {
      participants: participants(host, [{ id: crypto.randomUUID(), displayName: "Convidada", userId: null }]),
    });
    const first = await room.send();
    const retry = await room.send();

    expect(retry).toEqual(first);
    expect(retry.view.room).not.toHaveProperty("currentBill");
    const count = await withPg(async (db) => {
      const result = await db.query("select count(*)::int as count from public.assignment_rooms where id = $1", [
        room.roomId,
      ]);
      return result.rows[0]?.count;
    });
    expect(count).toBe(1);

    const otherHeader = await prepareRoom(hostActor, host, {
      header: { ...header, title: "Outro" },
    });
    const mismatches = [
      { ...room.args, p_header_ct: otherHeader.args.p_header_ct },
      { ...room.args, p_join_token: joinToken("B") },
    ];
    for (const mismatch of mismatches) {
      expect(await expectRpcError(hostClient.rpc("create_assignment_room", mismatch))).toContain("invalid_argument");
    }
  });

  it("keeps each line's icon in the sealed draft and the draft immutable", async () => {
    const iconItems: CreateRoomInput["items"] = [
      { ...items[0], icon: "pizza" },
      {
        description: "Guaraná",
        quantityMilliunits: 1_000,
        unitPriceCents: 700,
        totalPriceCents: 700,
        splitMode: "per_unit",
      },
    ];
    const room = await prepareRoom(hostActor, host, { items: iconItems });
    const { view } = await room.send();
    expect(view.room.items.map((item) => item.icon)).toEqual(["pizza", undefined]);
    expect((await room.send()).view).toEqual(view);

    for (const icon of ["caviar", "Pizza", "", "pizza grande", "../beer", "a".repeat(33)]) {
      await expect(prepareRoom(hostActor, host, { items: [{ ...items[0], icon }] })).rejects.toMatchObject({
        code: "invalid_argument",
      });
    }

    await withPg(async (db) => {
      await expect(
        db.query(
          "update public.assignment_room_items set draft_ct = decode('00', 'hex') where room_id = $1 and ordinal = 0",
          [room.roomId],
        ),
      ).rejects.toMatchObject({
        message: expect.stringContaining("assignment_room_item_identity_immutable"),
      });
    });
  });

  it("rejects receipts that break the sealing rules before any RPC", async () => {
    await expect(prepareRoom(hostActor, host, { items: [{ ...items[0], totalPriceCents: 2_499 }] })).rejects.toThrow(
      "totalPriceCents is not the exact line total",
    );

    await expect(prepareRoom(hostActor, host, { header: { ...header, fixedFeeCents: 99_999_999 } })).rejects.toThrow(
      "summary total is out of bounds",
    );

    const duplicateId = crypto.randomUUID();
    await expect(
      prepareRoom(hostActor, host, {
        participants: [
          { id: duplicateId, displayName: host.name, userId: host.id },
          { id: duplicateId, displayName: "Pessoa", userId: null },
        ],
      }),
    ).rejects.toThrow("people repeat an id");

    await expect(
      prepareRoom(hostActor, host, {
        items: Array.from({ length: 101 }, (_, index) => ({
          description: `Item ${index}`,
          quantityMilliunits: 1_000,
          unitPriceCents: 1,
          totalPriceCents: 1,
          splitMode: "per_unit",
        })),
      }),
    ).rejects.toThrow("items are out of bounds");

    await expect(
      prepareRoom(hostActor, host, {
        participants: participants(
          host,
          Array.from({ length: 50 }, (_, index) => ({
            id: crypto.randomUUID(),
            displayName: `Pessoa ${index}`,
            userId: null,
          })),
        ),
      }),
    ).rejects.toThrow("people are out of bounds");
  });

  it("validates participant identities on the server", async () => {
    const missingUser = await prepareRoom(hostActor, host, {
      participants: participants(host, [
        {
          id: crypto.randomUUID(),
          displayName: "Inexistente",
          userId: crypto.randomUUID(),
        },
      ]),
    });
    expect(await expectRpcError(hostClient.rpc("create_assignment_room", missingUser.args))).toContain(
      "user_not_found",
    );

    const pending = await createTestUser({ onboarded: false });
    const pendingParticipant = await prepareRoom(hostActor, host, {
      participants: participants(host, [
        {
          id: crypto.randomUUID(),
          displayName: pending.name,
          userId: pending.id,
        },
      ]),
    });
    expect(await expectRpcError(hostClient.rpc("create_assignment_room", pendingParticipant.args))).toContain(
      "user_not_found",
    );
  });

  it("rotates join access only for the host of an open room", async () => {
    const room = await prepareRoom(hostActor, host);
    const { view: first } = await room.send();
    const before = await withPg(async (db) => {
      const result = await db.query<{ digest: string; topic: string }>(
        "select encode(join_digest, 'hex') as digest, broadcast_topic as topic " +
          "from guest_credentials.assignment_room_access where room_id = $1",
        [room.roomId],
      );
      return result.rows[0];
    });

    expect(
      await expectRpcError(
        outsiderClient.rpc("rotate_assignment_room_join", {
          p_room_id: room.roomId,
          p_join_token: joinToken("B"),
        }),
      ),
    ).toContain("not_room_host");

    const { data, error } = await hostClient.rpc("rotate_assignment_room_join", {
      p_room_id: room.roomId,
      p_join_token: joinToken("B"),
    });
    if (error) throw new Error(error.message);
    const rotated = decodeRpcData("rotate_assignment_room_join", data, decodeSealedRoomView);
    expect(rotated.room.revision).toBe(first.room.revision + 1);
    expect(rotated.room.topic).toBe(before?.topic);

    const after = await withPg(async (db) => {
      const result = await db.query<{ digest: string; seconds: number }>(
        "select encode(join_digest, 'hex') as digest, " +
          "extract(epoch from (join_expires_at - now()))::int as seconds " +
          "from guest_credentials.assignment_room_access where room_id = $1",
        [room.roomId],
      );
      return result.rows[0];
    });
    expect(after?.digest).not.toBe(before?.digest);
    expect(after?.seconds).toBeGreaterThan(6 * 24 * 60 * 60);

    await withPg(async (db) => {
      await db.query("update public.assignment_rooms set status = 'closed', closed_at = now() where id = $1", [
        room.roomId,
      ]);
    });
    expect(
      await expectRpcError(
        hostClient.rpc("rotate_assignment_room_join", {
          p_room_id: room.roomId,
          p_join_token: joinToken("C"),
        }),
      ),
    ).toContain("room_closed");
  });

  describe("a new code for a room", () => {
    const codeInForce = async (roomId: string) => {
      const { rows } = await withPg((db) =>
        db.query<{ digest: string; revision: string }>(
          "select encode(a.join_digest, 'hex') as digest, r.revision from guest_credentials.assignment_room_access a " +
            "join public.assignment_rooms r on r.id = a.room_id where a.room_id = $1",
          [roomId],
        ),
      );
      return rows[0];
    };
    const digestOf = (token: string) => createHash("sha256").update(token).digest("hex");
    /** The room's revision after the change, or why it was refused. */
    const rotate = async (client: Client, roomId: string, token: string, known: number) => {
      const { data, error } = await client.rpc("rotate_assignment_room_join", {
        p_room_id: roomId,
        p_join_token: token,
        p_known_revision: known,
      });
      if (error) return error.message;
      return decodeRpcData("rotate_assignment_room_join", data, decodeSealedRoomView).room.revision;
    };
    const openRoom = async (extra: Participants = []) => {
      const { roomId, send } = await prepareRoom(hostActor, host, { participants: participants(host, extra) });
      const { view } = await send();
      return { roomId, seen: view.room.revision };
    };

    it("is refused when the request had not seen the one in force", async () => {
      const { roomId, seen } = await openRoom();

      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe(seen + 1);
      expect(await rotate(hostClient, roomId, joinToken("C"), seen)).toBe("stale_version");
      expect((await codeInForce(roomId))?.digest).toBe(digestOf(joinToken("B")));

      expect(await rotate(hostClient, roomId, joinToken("C"), seen + 1)).toBe(seen + 2);
      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe("stale_version");
      expect(await codeInForce(roomId)).toEqual({ digest: digestOf(joinToken("C")), revision: String(seen + 2) });
    });

    it("changes nothing when the one in force is sent again", async () => {
      const { roomId, seen } = await openRoom();

      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe(seen + 1);
      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe(seen + 1);
    });

    it("goes through while people keep tapping in the room", async () => {
      const { roomId, seen } = await openRoom();
      await withPg((db) =>
        db.query("update public.assignment_rooms set revision = revision + 9 where id = $1", [roomId]),
      );

      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe(seen + 10);
    });

    it("is refused when it was asked for before a removal that changed the code", async () => {
      const guest = { id: crypto.randomUUID(), displayName: "Bia", userId: null };
      const { roomId, seen } = await openRoom([guest]);
      const removed = await hostClient.rpc("remove_assignment_room_participant", {
        p_room_id: roomId,
        p_participant_id: guest.id,
        p_expected_revision: seen,
        p_join_token: joinToken("D"),
      });
      expect(removed.error).toBeNull();

      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe("stale_version");
      expect((await codeInForce(roomId))?.digest).toBe(digestOf(joinToken("D")));
    });

    it("still replaces any code when an installed app asks, and an older request loses to it", async () => {
      const { roomId, seen } = await openRoom();
      expect(await rotate(hostClient, roomId, joinToken("B"), seen)).toBe(seen + 1);

      const installed = await hostClient.rpc("rotate_assignment_room_join", {
        p_room_id: roomId,
        p_join_token: joinToken("E"),
      });
      expect(installed.error).toBeNull();
      expect(await rotate(hostClient, roomId, joinToken("C"), seen + 1)).toBe("stale_version");
      expect((await codeInForce(roomId))?.digest).toBe(digestOf(joinToken("E")));
    });

    it("belongs to the host", async () => {
      const { roomId, seen } = await openRoom();

      expect(await rotate(outsiderClient, roomId, joinToken("B"), seen)).toBe("not_room_host");
      expect(await rotate(hostClient, roomId, joinToken("B"), 0)).toBe("invalid_argument");
      expect(await rotate(hostClient, crypto.randomUUID(), joinToken("B"), seen)).toBe("room_not_found");
      expect((await codeInForce(roomId))?.revision).toBe(String(seen));
    });
  });

  it("keeps reviewed receipt fields, ordinals, and the host immutable", async () => {
    const room = await prepareRoom(hostActor, host);
    const { view } = await room.send();
    const itemId = view.room.items[0]?.id;
    const hostParticipantId = view.room.participants[0]?.id;
    expect(itemId).toBeDefined();
    expect(hostParticipantId).toBeDefined();

    await withPg(async (db) => {
      await expect(
        db.query("update public.assignment_rooms set group_target = $2::jsonb where id = $1", [
          room.roomId,
          JSON.stringify({ kind: "new", name: "Outra" }),
        ]),
      ).rejects.toMatchObject({
        message: expect.stringContaining("assignment_room_identity_immutable"),
      });
      await expect(
        db.query("update public.assignment_room_items set ordinal = 2 where room_id = $1 and id = $2", [
          room.roomId,
          itemId,
        ]),
      ).rejects.toMatchObject({
        message: expect.stringContaining("assignment_room_item_identity_immutable"),
      });
      await expect(
        db.query("update public.assignment_room_participants set removed_at = now() where room_id = $1 and id = $2", [
          room.roomId,
          hostParticipantId,
        ]),
      ).rejects.toMatchObject({
        message: expect.stringContaining("assignment_room_participant_identity_immutable"),
      });
    });
  });

  it("cascades standalone room data when its host is deleted", async () => {
    const disposable = await createTestUser();
    const actor = await createE2eeActor(disposable);
    const room = await prepareRoom(actor, disposable);
    await room.send();

    const { error } = await adminClient!.auth.admin.deleteUser(disposable.id);
    if (error) throw new Error(error.message);
    unregisterTestUser(disposable.id);

    const counts = await withPg(async (db) => {
      const result = await db.query(
        "select (select count(*) from public.assignment_rooms where id = $1)::int as rooms, " +
          "(select count(*) from public.assignment_room_items where room_id = $1)::int as items, " +
          "(select count(*) from public.assignment_room_participants where room_id = $1)::int as participants, " +
          "(select count(*) from guest_credentials.assignment_room_access where room_id = $1)::int as access",
        [room.roomId],
      );
      return result.rows[0];
    });
    expect(counts).toEqual({ rooms: 0, items: 0, participants: 0, access: 0 });
  });
});

async function ledgerCounts(hostId: string) {
  const { rows } = await withPg((db) =>
    db.query<Record<string, number>>(
      `with fixture_groups as (select id from public.groups where creator_id = $1)
     select (select count(*)::int from fixture_groups) as groups,
            (select count(*)::int from public.ledger_expenses where group_id in (select id from fixture_groups)) as expenses,
            (select count(*)::int from public.ledger_expense_versions where group_id in (select id from fixture_groups)) as versions,
            (select count(*)::int from public.ledger_guests where group_id in (select id from fixture_groups)) as guests,
            (select count(*)::int from public.ledger_settlements where group_id in (select id from fixture_groups)) as settlements,
            (select count(*)::int from public.ledger_membership_facts where group_id in (select id from fixture_groups)) as memberships`,
      [hostId],
    ),
  );
  return rows[0];
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room storage", () => {
  it("opens a one-person keyed room without writing any ledger facts", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const before = await ledgerCounts(ana.id);
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: "Viagem" },
      header,
      items,
    });

    expect(room.opened).toMatchObject({
      role: "host",
      room: { id: room.roomId, revision: 1, status: "open", title: "Almoço", totalCents: 2_850, claims: [] },
      groupTarget: { kind: "new", name: "Viagem" },
    });
    expect(room.opened.room).not.toHaveProperty("currentBill");
    expect(await ledgerCounts(ana.id)).toEqual(before);
    const { rows } = await withPg((db) =>
      db.query(
        `select room_owner_key_ct is not null as owner_wrap, room_key_ct, room_key_epoch, ledger_expense_id
       from public.assignment_rooms where id = $1`,
        [room.roomId],
      ),
    );
    expect(rows).toEqual([{ owner_wrap: true, room_key_ct: null, room_key_epoch: null, ledger_expense_id: null }]);
  });

  it("accepts an existing keyed group only for an accepted member", async () => {
    const [ana, bruno, diego] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, outsider] = await Promise.all([ana, diego].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      header,
      items,
      named: [{ id: crypto.randomUUID(), displayName: bruno.name, userId: bruno.id }],
    });
    expect(room.opened.groupTarget).toEqual({ kind: "existing", groupId });

    const foreign = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "existing", groupId },
      header,
      items,
      participants: [{ id: crypto.randomUUID(), displayName: diego.name, userId: diego.id }],
    });
    expect(await expectRpcError(outsider.client.rpc("create_assignment_room", foreign.args))).toBe("not_a_member");
  });
});

import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { type ActorRoom, type ActorRoomSlot, anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  signInSecondSession,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import type { Database } from "@/shared/backend/database";

type Phone = { client: SupabaseClient<Database>; deviceId: string };

let host: E2eeActor;

function openRoom(groupTarget: AssignmentGroupTarget = { kind: "new", name: "Bar" }): Promise<ActorRoom> {
  return openActorRoom(host, {
    hostName: "Ana",
    groupTarget,
    header: { title: "Bar", occurredOn: "2026-12-30", serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0 },
    items: [
      {
        description: "Porção",
        quantityMilliunits: 1_000,
        unitPriceCents: 4_200,
        totalPriceCents: 4_200,
        splitMode: "per_unit",
      },
    ],
  });
}

async function registered(client: SupabaseClient<Database>, label: string): Promise<Phone> {
  const { deviceId } = await rpcOk<{ deviceId: string }>(client, "register_device", { p_label: label });
  return { client, deviceId };
}

/** One account signed in on two phones. */
async function twoPhones(user: TestUser): Promise<[Phone, Phone]> {
  await registerTestKeys(user);
  const first = await registered(authenticateAs(user), "Celular");
  return [first, await registered(await signInSecondSession(user), "Celular novo")];
}

async function personOnTwoPhones(): Promise<{ user: TestUser; first: Phone; second: Phone }> {
  const [user] = await createTestUsers(1);
  const [first, second] = await twoPhones(user);
  return { user, first, second };
}

async function disconnect(user: TestUser, lost: Phone, from: Phone): Promise<void> {
  await rpcOk(from.client, "revoke_device", {
    p_device_id: lost.deviceId,
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: hex(64),
    p_expected_generation: await registerTestKeys(user),
  });
}

/** What the room answers to a phone that holds this access: "open", or the refusal. */
async function read(
  client: SupabaseClient<Database>,
  room: ActorRoom,
  { memberToken }: ActorRoomSlot,
): Promise<string> {
  const { error } = await client.rpc("get_assignment_room", { p_room_id: room.roomId, p_member_token: memberToken });
  return error === null ? "open" : error.message;
}

async function reopen(
  client: SupabaseClient<Database>,
  room: ActorRoom,
  { memberToken }: ActorRoomSlot,
): Promise<void> {
  const { error } = await client.rpc("refresh_assignment_room_member", {
    p_room_id: room.roomId,
    p_member_token: memberToken,
  });
  expect(error).toBeNull();
}

/** The phone's sign-in ends on the server, and the phone keeps what it had saved. */
async function endSession({ deviceId }: Phone): Promise<void> {
  const { rowCount } = await withPg((db) =>
    db.query("delete from auth.sessions s using public.account_devices d where d.id = $1 and s.id = d.session_id", [
      deviceId,
    ]),
  );
  expect(rowCount).toBe(1);
}

/** Turns the access into one from before the server knew which phone holds it. */
async function forgetPhone({ memberToken }: ActorRoomSlot): Promise<void> {
  const { rowCount } = await withPg((db) =>
    db.query(
      "update guest_credentials.assignment_room_members set session_id = null " +
        "where token_digest = extensions.digest(convert_to($1, 'UTF8'), 'sha256')",
      [memberToken],
    ),
  );
  expect(rowCount).toBe(1);
}

describe.skipIf(!isIntegrationTestReady)("a room opened on two phones of the same person", () => {
  beforeAll(async () => {
    host = await createE2eeActor((await createTestUsers(1))[0]);
  });

  it("stays open on the first phone when the second one enters it from the group", async () => {
    const [owner, member] = await createTestUsers(2);
    host = await createE2eeActor(owner);
    const groupId = await createKeyedGroup({ owner, accepted: [member] });
    const [first, second] = await twoPhones(member);
    const room = await openRoom({ kind: "existing", groupId });

    const here = await room.enter(first.client);
    const there = await room.enter(second.client);

    expect(there.participantId).toBe(here.participantId);
    expect(await read(first.client, room, here)).toBe("open");
    expect(await read(second.client, room, there)).toBe("open");
  });

  it("stays open on the first phone when the second one joins it by the link", async () => {
    const { first, second } = await personOnTwoPhones();
    const room = await openRoom();

    const here = await room.join(first.client);
    const there = await room.join(second.client);

    expect(there.participantId).toBe(here.participantId);
    expect(room.snapshot().participants).toHaveLength(2);
    expect(await read(first.client, room, here)).toBe("open");
    expect(await read(second.client, room, there)).toBe("open");
  });

  it("gives a phone that comes back one new access, and leaves the other phone's alone", async () => {
    const { first, second } = await personOnTwoPhones();
    const room = await openRoom();
    const before = await room.join(first.client);
    const there = await room.join(second.client);
    const after = await room.join(first.client);

    expect(await read(first.client, room, before)).toBe("invalid_token");
    expect(await read(first.client, room, after)).toBe("open");
    expect(await read(second.client, room, there)).toBe("open");
  });

  it("does not bring back one phone's expired access when the other opens the room", async () => {
    const { first, second } = await personOnTwoPhones();
    const room = await openRoom();
    const here = await room.join(first.client);
    const there = await room.join(second.client);
    await withPg((db) =>
      db.query(
        "update guest_credentials.assignment_room_members set expires_at = clock_timestamp() - interval '1 minute' " +
          "where token_digest = extensions.digest(convert_to($1, 'UTF8'), 'sha256')",
        [there.memberToken],
      ),
    );

    await reopen(first.client, room, here);

    expect(await read(second.client, room, there)).toBe("invalid_token");
  });

  it("closes on every phone when the host takes the person out", async () => {
    const { first, second } = await personOnTwoPhones();
    const room = await openRoom();
    const here = await room.join(first.client);
    const there = await room.join(second.client);
    const { error } = await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: room.roomId,
      p_participant_id: here.participantId,
      p_expected_revision: room.snapshot().revision,
      p_join_token: room.joinToken,
    });
    expect(error).toBeNull();

    expect(await read(first.client, room, here)).toBe("invalid_token");
    expect(await read(second.client, room, there)).toBe("invalid_token");
    await expect(room.join(second.client)).rejects.toMatchObject({ code: "invalid_token" });
  });
});

describe.skipIf(!isIntegrationTestReady)("a room after one of the person's phones is disconnected", () => {
  beforeAll(async () => {
    host = await createE2eeActor((await createTestUsers(1))[0]);
  });

  it("closes on that phone alone", async () => {
    const { user, first, second } = await personOnTwoPhones();
    const other = await personOnTwoPhones();
    const visitor = anonymousVisitor();
    const room = await openRoom();
    const here = await room.join(first.client);
    const there = await room.join(second.client);
    const friend = await room.join(other.first.client);
    const guest = await room.join(visitor, "Bia");

    await disconnect(user, second, first);

    expect(await read(visitor, room, there)).toBe("invalid_token");
    expect(await read(first.client, room, here)).toBe("open");
    expect(await read(other.first.client, room, friend)).toBe("open");
    expect(await read(visitor, room, guest)).toBe("open");
  });

  it("does not let that phone back in while its sign-in still counts", async () => {
    const { user, first, second } = await personOnTwoPhones();
    const room = await openRoom();
    await disconnect(user, second, first);

    await expect(room.join(second.client)).rejects.toMatchObject({ code: "session_revoked" });
    expect((await room.join(first.client)).participantId).toBe(room.snapshot().selfParticipantId);
  });

  it("gives no access to a phone that joins while it is being disconnected", async () => {
    const { user, first, second } = await personOnTwoPhones();
    const room = await openRoom();
    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select pg_advisory_xact_lock(hashtextextended($1::text, 73110922))",
        lockParams: [user.id],
        queryContains: ["revoke_device", "join_assignment_room"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "revoke_device",
          first: () => disconnect(user, second, first),
          second: () => room.join(second.client),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result).toMatchObject([
      { status: "fulfilled" },
      { status: "rejected", reason: { code: "session_revoked" } },
    ]);
  });

  it("cannot take over another phone's access, which would then end with the next disconnect", async () => {
    const { user, first, second } = await personOnTwoPhones();
    const third = await registered(await signInSecondSession(user), "Tablet");
    const room = await openRoom();
    const here = await room.join(first.client);
    await disconnect(user, second, first);

    await reopen(second.client, room, here);
    await disconnect(user, third, first);

    expect(await read(first.client, room, here)).toBe("open");
  });

  it("still counts the person as having entered, so recording the bill puts them in the group", async () => {
    const { user, first, second } = await personOnTwoPhones();
    const room = await openRoom();
    const { participantId } = await room.join(second.client);
    await disconnect(user, second, first);

    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId, ticks: 60_000 },
    ]);
    const { ack } = await (
      await host.prepareRoomFinalize({
        view: await room.close(),
        roomKey: room.roomKey,
        payers: [{ participantIndex: 0, amountCents: 4_200 }],
      })
    ).send();

    const { rows } = await withPg((db) =>
      db.query<{ status: string }>(
        "select status::text from public.group_members where group_id = $1 and user_id = $2",
        [ack.groupId, user.id],
      ),
    );
    expect(rows).toEqual([{ status: "accepted" }]);
  });

  describe("when the person had signed in again on it, which keeps the room open there", () => {
    it("closes on a phone that opened the room since", async () => {
      const { user, first, second } = await personOnTwoPhones();
      const room = await openRoom();
      const here = await room.join(first.client);
      const there = await room.join(second.client);
      const again = await registered(await signInSecondSession(user), "Celular novo");
      await reopen(again.client, room, there);

      await disconnect(user, again, first);

      expect(await read(anonymousVisitor(), room, there)).toBe("invalid_token");
      expect(await read(first.client, room, here)).toBe("open");
    });

    it("closes on a phone that opens the room while it is being disconnected", async () => {
      const { user, first, second } = await personOnTwoPhones();
      const room = await openRoom();
      const there = await room.join(second.client);
      const again = await registered(await signInSecondSession(user), "Celular novo");
      const databaseUrl = process.env.SUPABASE_DB_URL ?? "";

      // Holding the seat stops the phone after it has read which sign-in the access belongs to.
      const { result, contention } = await forceLockContentionRace(
        databaseUrl,
        {
          lockSql: "select id from public.assignment_room_participants where room_id = $1 and id = $2 for update",
          lockParams: [room.roomId, there.participantId],
          queryContains: ["refresh_assignment_room_member", "revoke_device"],
          expectedRacers: 2,
          expectedLockWaiters: 2,
        },
        () =>
          dispatchInOrder({
            databaseUrl,
            queryContains: "refresh_assignment_room_member",
            first: () => reopen(again.client, room, there),
            second: () => disconnect(user, again, first),
          }),
      );

      expect(result).toMatchObject([{ status: "fulfilled" }, { status: "fulfilled" }]);
      expect(await read(anonymousVisitor(), room, there)).toBe("invalid_token");
      expect(contention.observed).toBe(true);
    });

    it("closes on a phone that had not opened the room since", async () => {
      const { user, first, second } = await personOnTwoPhones();
      const room = await openRoom();
      const here = await room.join(first.client);
      const there = await room.join(second.client);
      await endSession(second);
      const again = await registered(await signInSecondSession(user), "Celular novo");

      await disconnect(user, again, first);

      expect(await read(anonymousVisitor(), room, there)).toBe("invalid_token");
      expect(await read(first.client, room, here)).toBe("open");
    });
  });

  describe("with access from before the server knew which phone holds it", () => {
    it("stays open on the phone that opened it since", async () => {
      const { user, first, second } = await personOnTwoPhones();
      const room = await openRoom();
      const here = await room.join(first.client);
      await forgetPhone(here);
      await reopen(first.client, room, here);

      await disconnect(user, second, first);

      expect(await read(first.client, room, here)).toBe("open");
    });

    it("closes with the phone that opened it since", async () => {
      const { user, first, second } = await personOnTwoPhones();
      const room = await openRoom();
      const there = await room.join(second.client);
      await forgetPhone(there);
      await reopen(second.client, room, there);
      const here = await room.join(first.client);

      await disconnect(user, second, first);

      expect(await read(second.client, room, there)).toBe("invalid_token");
      expect(await read(first.client, room, here)).toBe("open");
    });

    it("closes when no phone opened it since, because the disconnected one may hold it", async () => {
      const { user, first, second } = await personOnTwoPhones();
      const room = await openRoom();
      const unknown = await room.join(second.client);
      await forgetPhone(unknown);
      // Signed out, or signed in as someone else, says nothing about whose phone it is.
      await reopen(anonymousVisitor(), room, unknown);
      await reopen(host.client, room, unknown);

      await disconnect(user, second, first);

      expect(await read(second.client, room, unknown)).toBe("invalid_token");
      const again = await room.join(first.client);
      expect(await read(first.client, room, again)).toBe("open");
    });
  });
});

describe.skipIf(!isIntegrationTestReady)("disconnecting a phone", () => {
  it("still refuses to end the access of someone else's phone", async () => {
    const [owner] = await createTestUsers(1);
    host = await createE2eeActor(owner);
    const { first, second } = await personOnTwoPhones();
    const stranger = await personOnTwoPhones();
    const room = await openRoom();
    const there = await room.join(second.client);

    expect(
      await expectRpcError(
        stranger.first.client.rpc("revoke_device", {
          p_device_id: second.deviceId,
          p_identity_public_key: hex(32),
          p_encryption_public_key: hex(32),
          p_endorsement: hex(64),
          p_expected_generation: 1,
        }),
      ),
    ).toBe("device_not_found");
    expect(await read(second.client, room, there)).toBe("open");
    expect(await read(first.client, room, there)).toBe("open");
  });
});

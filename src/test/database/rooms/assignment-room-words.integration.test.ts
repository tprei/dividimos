import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { CreateRoomInput } from "@/rooms/domain/room";
import type { Database } from "@/shared/backend/database";
import { toPgBytea } from "@/shared/kernel/bytes";
import { anonymousVisitor, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type Client = SupabaseClient<Database>;

const ITEMS: CreateRoomInput["items"] = [
  { description: "Pizza", quantityMilliunits: 1_000, unitPriceCents: 4_000, totalPriceCents: 4_000, splitMode: "per_unit" },
];

function randomBytea(length: number): string {
  return toPgBytea(crypto.getRandomValues(new Uint8Array(length)));
}

async function openRoom(host: TestUser, client: Client): Promise<string> {
  const { args } = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget: { kind: "new", name: "Pizza" },
    header: { title: "Pizza", occurredOn: "2026-12-29", serviceFeeBasisPoints: 0, fixedFeeCents: 0 },
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  const { error } = await client.rpc("create_assignment_room", args);
  if (error) throw new Error(error.message);
  return args.p_room_id;
}

describe.skipIf(!isIntegrationTestReady)("the two words of a room", () => {
  let hostClient: Client;
  let otherClient: Client;
  let host: TestUser;
  let other: TestUser;
  const visitor = () => anonymousVisitor();

  beforeAll(async () => {
    [host, other] = (await createTestUsers(2)) as [TestUser, TestUser];
    hostClient = authenticateAs(host);
    otherClient = authenticateAs(other);
  });

  const setWords = (client: Client, roomId: string, lookup: string, invite = randomBytea(164)) =>
    client.rpc("set_assignment_room_words", { p_room_id: roomId, p_lookup: lookup, p_invite_ct: invite });
  const findWords = (client: Client, lookup: string) => client.rpc("find_assignment_room_words", { p_lookup: lookup });

  it("opens a room for someone without an account, and only the host chooses its words", async () => {
    const roomId = await openRoom(host, hostClient);
    const [lookup, invite] = [randomBytea(32), randomBytea(164)];

    expect(await expectRpcError(setWords(otherClient, roomId, lookup))).toContain("not_room_host");
    expect((await setWords(hostClient, roomId, lookup, invite)).error).toBeNull();
    expect((await findWords(visitor(), lookup)).data).toEqual({ inviteCt: invite });
    expect(await expectRpcError(setWords(visitor(), roomId, lookup))).toContain("permission denied");
    expect((await findWords(visitor(), randomBytea(32))).data).toEqual({ inviteCt: null });
  });

  it("keeps two open rooms from sharing words", async () => {
    const [mine, theirs] = [await openRoom(host, hostClient), await openRoom(other, otherClient)];
    const lookup = randomBytea(32);
    expect((await setWords(hostClient, mine, lookup)).error).toBeNull();

    expect(await expectRpcError(setWords(otherClient, theirs, lookup))).toContain("room_words_taken");
  });

  it("stops the words when they are swapped, when the link changes and when the room closes, and keeps no trace", async () => {
    const roomId = await openRoom(host, hostClient);
    const [first, second, third] = [randomBytea(32), randomBytea(32), randomBytea(32)];
    await setWords(hostClient, roomId, first);
    await setWords(hostClient, roomId, second);
    expect((await findWords(visitor(), first)).data).toEqual({ inviteCt: null });

    const joinToken = `armj1_${"W".repeat(43)}`;
    await hostClient.rpc("rotate_assignment_room_join", { p_room_id: roomId, p_join_token: joinToken });
    expect((await findWords(visitor(), second)).data).toEqual({ inviteCt: null });

    expect((await setWords(hostClient, roomId, third)).error).toBeNull();
    await withPg((db) => db.query("update public.assignment_rooms set status = 'cancelled' where id = $1", [roomId]));
    expect((await findWords(visitor(), third)).data).toEqual({ inviteCt: null });
    expect(await expectRpcError(setWords(hostClient, roomId, third))).toContain("room_closed");
    const kept = await withPg((db) =>
      db.query("select 1 from guest_credentials.assignment_room_words where room_id = $1", [roomId]),
    );
    expect(kept.rowCount).toBe(0);
  });

  it("frees the words of a room that no longer needs them", async () => {
    const [mine, theirs] = [await openRoom(host, hostClient), await openRoom(other, otherClient)];
    const lookup = randomBytea(32);
    await setWords(hostClient, mine, lookup);
    await withPg((db) =>
      db.query("update guest_credentials.assignment_room_words set expires_at = now() - interval '1 minute' where room_id = $1", [mine]),
    );
    expect((await findWords(visitor(), lookup)).data).toEqual({ inviteCt: null });

    expect((await setWords(otherClient, theirs, lookup)).error).toBeNull();
  });

  it("stops answering an address after twenty wrong guesses, even with the right words", async () => {
    const roomId = await openRoom(host, hostClient);
    const lookup = randomBytea(32);
    await setWords(hostClient, roomId, lookup);
    const forget = () =>
      withPg((db) => db.query("delete from public.rate_limit_counters where bucket = 'room_words.wrong'"));
    await forget();
    const guesser = visitor();
    for (let guess = 0; guess < 20; guess += 1) await findWords(guesser, randomBytea(32));

    expect(await expectRpcError(findWords(guesser, lookup))).toContain("room_words_rate_limited");

    await forget();
    expect((await findWords(guesser, lookup)).error).toBeNull();
  });
});

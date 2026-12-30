import type { SupabaseClient } from "@supabase/supabase-js";
import { Client as DatabaseSession } from "pg";
import { beforeAll, describe, expect, it, vi } from "vitest";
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
  {
    description: "Pizza",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
    splitMode: "per_unit",
  },
];

function randomBytea(length: number): string {
  return toPgBytea(crypto.getRandomValues(new Uint8Array(length)));
}

async function openRoom(host: TestUser, client: Client): Promise<string> {
  const { args } = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget: { kind: "new", name: "Pizza" },
    header: { title: "Pizza", occurredOn: "2026-12-29", serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0 },
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  const { error } = await client.rpc("create_assignment_room", args);
  if (error) throw new Error(error.message);
  return args.p_room_id;
}

const HOLD_THE_MISS_COUNTER =
  "insert into public.rate_limit_counters (bucket, subject, window_start, count) values ('room_numbers.wrong', $1, now(), 1)";
const COUNT_WAITING_SESSIONS =
  "select count(distinct pid)::int as waiting from pg_locks where not granted and pid = any($1)";

async function anonymousGuesserAt(address: string) {
  const session = new DatabaseSession(process.env.SUPABASE_DB_URL);
  await session.connect();
  const { rows } = await session.query<{ pid: number }>(
    "select pg_backend_pid() as pid, set_config('request.headers', $1, false)",
    [JSON.stringify({ "cf-connecting-ip": address })],
  );
  await session.query("set role anon");
  return {
    pid: rows[0]?.pid,
    guessWrong: () =>
      session.query("select public.find_assignment_room_number($1)", [randomBytea(32)]).then(
        () => "answered",
        (error: Error) => error.message,
      ),
    leave: () => session.end(),
  };
}

function randomAddress(): string {
  return `2001:db8::${crypto.randomUUID().slice(0, 4)}:${crypto.randomUUID().slice(0, 4)}`;
}

describe.skipIf(!isIntegrationTestReady)("the number of a room", () => {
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

  const setNumber = (client: Client, roomId: string, lookup: string, invite = randomBytea(164)) =>
    client.rpc("set_assignment_room_number", { p_room_id: roomId, p_lookup: lookup, p_invite_ct: invite });
  const findNumber = (client: Client, lookup: string) =>
    client.rpc("find_assignment_room_number", { p_lookup: lookup });

  it("opens a room for someone without an account, and only the host gives it a number", async () => {
    const roomId = await openRoom(host, hostClient);
    const [lookup, invite] = [randomBytea(32), randomBytea(164)];

    expect(await expectRpcError(setNumber(otherClient, roomId, lookup))).toContain("not_room_host");
    expect((await setNumber(hostClient, roomId, lookup, invite)).error).toBeNull();
    expect((await findNumber(visitor(), lookup)).data).toEqual({ inviteCt: invite });
    expect(await expectRpcError(setNumber(visitor(), roomId, lookup))).toContain("permission denied");
    expect((await findNumber(visitor(), randomBytea(32))).data).toEqual({ inviteCt: null });
  });

  it("keeps two open rooms from sharing a number", async () => {
    const [mine, theirs] = [await openRoom(host, hostClient), await openRoom(other, otherClient)];
    const lookup = randomBytea(32);
    expect((await setNumber(hostClient, mine, lookup)).error).toBeNull();

    expect(await expectRpcError(setNumber(otherClient, theirs, lookup))).toContain("room_number_taken");
  });

  it("stops a number when there is a newer one, when the link changes and when the room closes, and keeps no trace", async () => {
    const roomId = await openRoom(host, hostClient);
    const [first, second, third] = [randomBytea(32), randomBytea(32), randomBytea(32)];
    await setNumber(hostClient, roomId, first);
    await setNumber(hostClient, roomId, second);
    expect((await findNumber(visitor(), first)).data).toEqual({ inviteCt: null });

    const joinToken = `armj1_${"W".repeat(43)}`;
    await hostClient.rpc("rotate_assignment_room_join", { p_room_id: roomId, p_join_token: joinToken });
    expect((await findNumber(visitor(), second)).data).toEqual({ inviteCt: null });

    expect((await setNumber(hostClient, roomId, third)).error).toBeNull();
    await withPg((db) => db.query("update public.assignment_rooms set status = 'cancelled' where id = $1", [roomId]));
    expect((await findNumber(visitor(), third)).data).toEqual({ inviteCt: null });
    expect(await expectRpcError(setNumber(hostClient, roomId, third))).toContain("room_closed");
    const kept = await withPg((db) =>
      db.query("select 1 from guest_credentials.assignment_room_numbers where room_id = $1", [roomId]),
    );
    expect(kept.rowCount).toBe(0);
  });

  it("lasts five minutes on the host's screen and one more on the server", async () => {
    const roomId = await openRoom(host, hostClient);
    expect((await setNumber(hostClient, roomId, randomBytea(32))).data).toEqual({ lifetimeSeconds: 300 });

    const seconds = await withPg(async (db) => {
      const result = await db.query<{ seconds: number }>(
        "select extract(epoch from expires_at - now())::int as seconds from guest_credentials.assignment_room_numbers where room_id = $1",
        [roomId],
      );
      return result.rows[0]?.seconds;
    });
    expect(seconds).toBeGreaterThan(330);
    expect(seconds).toBeLessThanOrEqual(360);
  });

  it("frees a number that expired", async () => {
    const [mine, theirs] = [await openRoom(host, hostClient), await openRoom(other, otherClient)];
    const lookup = randomBytea(32);
    await setNumber(hostClient, mine, lookup);
    await withPg((db) =>
      db.query(
        "update guest_credentials.assignment_room_numbers set expires_at = now() - interval '1 minute' where room_id = $1",
        [mine],
      ),
    );
    expect((await findNumber(visitor(), lookup)).data).toEqual({ inviteCt: null });

    expect((await setNumber(otherClient, theirs, lookup)).error).toBeNull();
  });

  it("stops answering an address after twenty wrong guesses, even with the right number", async () => {
    const roomId = await openRoom(host, hostClient);
    const lookup = randomBytea(32);
    await setNumber(hostClient, roomId, lookup);
    const forget = () =>
      withPg((db) => db.query("delete from public.rate_limit_counters where bucket = 'room_numbers.wrong'"));
    await forget();
    const guesser = visitor();
    for (let guess = 0; guess < 20; guess += 1) await findNumber(guesser, randomBytea(32));

    expect(await expectRpcError(findNumber(guesser, lookup))).toContain("room_number_rate_limited");

    await forget();
    expect((await findNumber(guesser, lookup)).error).toBeNull();
  });

  it("answers twenty of forty wrong guesses sent at once from one address, without holding up another address", async () => {
    const address = randomAddress();
    const elsewhere = await anonymousGuesserAt(randomAddress());
    const guessers = await Promise.all(Array.from({ length: 40 }, () => anonymousGuesserAt(address)));
    try {
      const outcomes = await withPg(async (db) => {
        await db.query("begin");
        await db.query(HOLD_THE_MISS_COUNTER, [address]);
        const guesses = guessers.map(({ guessWrong }) => guessWrong());
        await vi.waitFor(async () => {
          const { rows } = await db.query<{ waiting: number }>(COUNT_WAITING_SESSIONS, [
            guessers.map(({ pid }) => pid),
          ]);
          expect(rows[0]?.waiting).toBe(40);
        }, 10_000);
        expect(await elsewhere.guessWrong()).toBe("answered");
        await db.query("rollback");
        return Promise.all(guesses);
      });

      expect(outcomes.filter((outcome) => outcome === "answered")).toHaveLength(20);
      expect(outcomes.filter((outcome) => outcome === "room_number_rate_limited")).toHaveLength(20);
    } finally {
      await Promise.all([elsewhere, ...guessers].map(({ leave }) => leave()));
    }
  });
});

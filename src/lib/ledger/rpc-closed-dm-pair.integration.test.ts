import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { readFixtureBootstrap, readFixtureMetadata } from "@/test/chat-fixture";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

type DmResult = { groupId: string; created: boolean };

type GroupFacts = {
  ledger_version: string;
  closed: boolean;
  members: number;
  wraps: number;
  events: number;
};

async function rpcOk<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  if (data === null) throw new Error(`${fn} returned no data`);
  return data;
}

async function closeDm(groupId: string): Promise<void> {
  await withPg((db) => db.query("update public.groups set dm_closed_at = now() where id = $1", [groupId]));
}

async function groupFacts(groupId: string): Promise<GroupFacts> {
  const result = await withPg((db) =>
    db.query<GroupFacts>(
      `select g.ledger_version::text as ledger_version,
              g.dm_closed_at is not null as closed,
              (select count(*)::int from public.group_members m where m.group_id = g.id) as members,
              (select count(*)::int from public.keyring_wraps w where w.group_id = g.id) as wraps,
              (select count(*)::int from public.group_events e where e.group_id = g.id) as events
         from public.groups g
        where g.id = $1`,
      [groupId],
    ),
  );
  return result.rows[0];
}

async function dmGroupsFor(a: TestUser, b: TestUser): Promise<Array<{ id: string; closed: boolean }>> {
  const result = await withPg((db) =>
    db.query<{ id: string; closed: boolean }>(
      `select id, dm_closed_at is not null as closed
         from public.groups
        where kind = 'dm'
          and dm_user_a = least($1::uuid, $2::uuid)
          and dm_user_b = greatest($1::uuid, $2::uuid)`,
      [a.id, b.id],
    ),
  );
  return result.rows;
}

describe.skipIf(!isIntegrationTestReady)("closed DM pairs", () => {
  it("opens a fresh keyed DM for the former invitee and leaves the closed pair untouched", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", await dmArgs(ana, bruno.id));
    expect(first.created).toBe(true);
    await closeDm(first.groupId);
    const closedBefore = await groupFacts(first.groupId);
    expect(closedBefore).toMatchObject({ closed: true, members: 2, wraps: 2 });

    const restart = await rpcOk<DmResult>(authenticateAs(bruno), "get_or_create_dm", await dmArgs(bruno, ana.id));
    expect(restart.created).toBe(true);
    expect(restart.groupId).not.toBe(first.groupId);
    expect(await groupFacts(restart.groupId)).toMatchObject({ closed: false, members: 2, wraps: 2 });

    const repeat = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", await dmArgs(ana, bruno.id));
    expect(repeat).toMatchObject({ groupId: restart.groupId, created: false });

    expect(await groupFacts(first.groupId)).toEqual(closedBefore);
    const pair = await dmGroupsFor(ana, bruno);
    expect(pair).toHaveLength(2);
    expect(pair).toEqual(
      expect.arrayContaining([
        { id: first.groupId, closed: true },
        { id: restart.groupId, closed: false },
      ]),
    );
  });

  it("reopens a closed pair with committed args and repeats it idempotently", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await rpcOk<DmResult>(
      authenticateAs(ana),
      "get_or_create_dm",
      await dmArgs(ana, bruno.id),
    );
    await closeDm(first.groupId);

    const restart = await rpcOk<DmResult>(
      authenticateAs(bruno),
      "get_or_create_dm",
      await dmArgs(bruno, ana.id),
    );
    expect(restart.created).toBe(true);
    expect(restart.groupId).not.toBe(first.groupId);

    const repeat = await rpcOk<DmResult>(
      authenticateAs(ana),
      "get_or_create_dm",
      await dmArgs(ana, bruno.id),
    );
    expect(repeat).toMatchObject({ groupId: restart.groupId, created: false });
  });

  it("refuses a keyless restart on a closed pair and discovers the active DM once it exists", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", await dmArgs(ana, bruno.id));
    await closeDm(first.groupId);

    const refusal = await expectRpcError(
      Promise.resolve(authenticateAs(bruno).rpc("get_or_create_dm", { p_user_id: ana.id, p_wraps: null })),
    );
    expect(refusal).toBe("keyring_required");
    expect(await dmGroupsFor(ana, bruno)).toEqual([{ id: first.groupId, closed: true }]);

    const restart = await rpcOk<DmResult>(authenticateAs(bruno), "get_or_create_dm", await dmArgs(bruno, ana.id));
    const discovered = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", { p_user_id: bruno.id, p_wraps: null });
    expect(discovered).toMatchObject({ groupId: restart.groupId, created: false });
  });

  it("rejects nudges on a closed pair without writing events", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", await dmArgs(ana, bruno.id));
    await closeDm(first.groupId);
    const before = await groupFacts(first.groupId);

    const refusal = await expectRpcError(
      Promise.resolve(
        authenticateAs(ana).rpc("send_nudge", { p_group_id: first.groupId, p_user_id: bruno.id }),
      ),
    );
    expect(refusal).toBe("dm_closed");
    expect(await groupFacts(first.groupId)).toEqual(before);
  });

  it("reports dmState declined to the old accepter and normal on the fresh pair", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const closed = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", await dmArgs(ana, bruno.id));
    await closeDm(closed.groupId);

    const closedMeta = await readFixtureMetadata(authenticateAs(ana), closed.groupId);
    expect(closedMeta).toMatchObject({ dmState: "declined" });

    const fresh = await rpcOk<DmResult>(authenticateAs(bruno), "get_or_create_dm", await dmArgs(bruno, ana.id));
    const freshMeta = await readFixtureMetadata(authenticateAs(bruno), fresh.groupId);
    expect(freshMeta).toMatchObject({ dmState: "normal" });
    const anaBoot = await readFixtureBootstrap(authenticateAs(ana));
    expect(anaBoot.groups.find(({ group }) => group.id === closed.groupId)).toMatchObject({ dmState: "declined" });
    expect(anaBoot.groups.find(({ group }) => group.id === fresh.groupId)).toMatchObject({ dmState: "normal" });
    const brunoBoot = await readFixtureBootstrap(authenticateAs(bruno));
    expect(brunoBoot.groups.find(({ group }) => group.id === closed.groupId)).toMatchObject({
      dmState: "declined",
      lastEventId: 0,
      lastMessage: null,
      unreadCount: 0,
    });
    expect(brunoBoot.groups.find(({ group }) => group.id === fresh.groupId)).toMatchObject({ dmState: "normal" });
  });
});

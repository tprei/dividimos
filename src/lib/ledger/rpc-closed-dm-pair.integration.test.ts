import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  withPg,
  type KeyedDmCreateArgs,
  type TestUser,
} from "@/test/integration-helpers";
import { decodeGroupLedgerMetadata, decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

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

function withoutCommitment({ p_user_id, p_group_id, p_wraps }: KeyedDmCreateArgs): Record<string, unknown> {
  return { p_user_id, p_group_id, p_wraps };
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

  it("reopens a closed pair through the three-argument keyed overload", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await rpcOk<DmResult>(
      authenticateAs(ana),
      "get_or_create_dm",
      withoutCommitment(await dmArgs(ana, bruno.id)),
    );
    await closeDm(first.groupId);

    const restart = await rpcOk<DmResult>(
      authenticateAs(bruno),
      "get_or_create_dm",
      withoutCommitment(await dmArgs(bruno, ana.id)),
    );
    expect(restart.created).toBe(true);
    expect(restart.groupId).not.toBe(first.groupId);

    const repeat = await rpcOk<DmResult>(
      authenticateAs(ana),
      "get_or_create_dm",
      withoutCommitment(await dmArgs(ana, bruno.id)),
    );
    expect(repeat).toMatchObject({ groupId: restart.groupId, created: false });
  });

  it("refuses a keyless restart on a closed pair and discovers the active DM once it exists", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", await dmArgs(ana, bruno.id));
    await closeDm(first.groupId);

    const refusal = await expectRpcError(
      Promise.resolve(authenticateAs(bruno).rpc("get_or_create_dm", { p_user_id: ana.id })),
    );
    expect(refusal).toBe("keyring_required");
    expect(await dmGroupsFor(ana, bruno)).toEqual([{ id: first.groupId, closed: true }]);

    const restart = await rpcOk<DmResult>(authenticateAs(bruno), "get_or_create_dm", await dmArgs(bruno, ana.id));
    const discovered = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", { p_user_id: bruno.id });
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

    const closedMeta = await rpcOk<unknown>(
      authenticateAs(ana),
      "get_group_ledger_metadata",
      { p_group_id: closed.groupId },
    );
    expect(decodeGroupLedgerMetadata(closedMeta, ["metadata"])).toMatchObject({ value: { dmState: "declined" } });

    const fresh = await rpcOk<DmResult>(authenticateAs(bruno), "get_or_create_dm", await dmArgs(bruno, ana.id));
    const freshMeta = await rpcOk<unknown>(
      authenticateAs(bruno),
      "get_group_ledger_metadata",
      { p_group_id: fresh.groupId },
    );
    expect(decodeGroupLedgerMetadata(freshMeta, ["metadata"])).toMatchObject({ value: { dmState: "normal" } });
    const anaBoot = actorRpcValue(await authenticateAs(ana).rpc("bootstrap_ledger"), decodeLedgerBootstrap);
    expect(anaBoot.groups.find(({ group }) => group.id === closed.groupId)).toMatchObject({ dmState: "declined" });
    expect(anaBoot.groups.find(({ group }) => group.id === fresh.groupId)).toMatchObject({ dmState: "normal" });
    const brunoBoot = actorRpcValue(await authenticateAs(bruno).rpc("bootstrap_ledger"), decodeLedgerBootstrap);
    expect(brunoBoot.groups.find(({ group }) => group.id === closed.groupId)).toMatchObject({
      dmState: "declined",
      lastEventId: 0,
      lastMessage: null,
      unreadCount: 0,
    });
    expect(brunoBoot.groups.find(({ group }) => group.id === fresh.groupId)).toMatchObject({ dmState: "normal" });
  });
});

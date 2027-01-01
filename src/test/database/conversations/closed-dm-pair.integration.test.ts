import { describe, expect, it } from "vitest";
import { closeDm } from "@/test/e2ee-actor-fixtures";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  queryRows,
  type TestUser,
} from "@/test/integration-helpers";
import { readFixtureBootstrap, readFixtureMetadata } from "@/test/chat-fixture";

type DmResult = { groupId: string; created: boolean };

type GroupFacts = {
  ledger_version: string;
  closed: boolean;
  members: number;
  wraps: number;
  events: number;
};

async function openDm(opener: TestUser, peer: TestUser): Promise<DmResult> {
  return rpcOk<DmResult>(authenticateAs(opener), "get_or_create_dm", await dmArgs(opener, peer.id));
}

async function groupFacts(groupId: string): Promise<GroupFacts> {
  const [facts] = await queryRows<GroupFacts>(
    `select g.ledger_version::text as ledger_version,
            g.dm_closed_at is not null as closed,
            (select count(*)::int from public.group_members m where m.group_id = g.id) as members,
            (select count(*)::int from public.keyring_wraps w where w.group_id = g.id) as wraps,
            (select count(*)::int from public.group_events e where e.group_id = g.id) as events
       from public.groups g
      where g.id = $1`,
    [groupId],
  );
  return facts;
}

async function dmGroupsFor(a: TestUser, b: TestUser): Promise<Array<{ id: string; closed: boolean }>> {
  return queryRows<{ id: string; closed: boolean }>(
    `select id, dm_closed_at is not null as closed
       from public.groups
      where kind = 'dm'
        and dm_user_a = least($1::uuid, $2::uuid)
        and dm_user_b = greatest($1::uuid, $2::uuid)`,
    [a.id, b.id],
  );
}

describe.skipIf(!isIntegrationTestReady)("closed DM pairs", () => {
  it("opens a fresh keyed DM for the former invitee and leaves the closed pair untouched", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await openDm(ana, bruno);
    expect(first.created).toBe(true);
    await closeDm(first.groupId);
    const closedBefore = await groupFacts(first.groupId);
    expect(closedBefore).toMatchObject({ closed: true, members: 2, wraps: 2 });

    const restart = await openDm(bruno, ana);
    expect(restart.created).toBe(true);
    expect(restart.groupId).not.toBe(first.groupId);
    expect(await groupFacts(restart.groupId)).toMatchObject({ closed: false, members: 2, wraps: 2 });

    const repeat = await openDm(ana, bruno);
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
    const first = await openDm(ana, bruno);
    await closeDm(first.groupId);

    const restart = await openDm(bruno, ana);
    expect(restart.created).toBe(true);
    expect(restart.groupId).not.toBe(first.groupId);

    const repeat = await openDm(ana, bruno);
    expect(repeat).toMatchObject({ groupId: restart.groupId, created: false });
  });

  it("refuses a keyless restart on a closed pair and discovers the active DM once it exists", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await openDm(ana, bruno);
    await closeDm(first.groupId);

    const refusal = await expectRpcError(
      authenticateAs(bruno).rpc("get_or_create_dm", { p_user_id: ana.id, p_wraps: null }),
    );
    expect(refusal).toBe("keyring_required");
    expect(await dmGroupsFor(ana, bruno)).toEqual([{ id: first.groupId, closed: true }]);

    const restart = await openDm(bruno, ana);
    const discovered = await rpcOk<DmResult>(authenticateAs(ana), "get_or_create_dm", {
      p_user_id: bruno.id,
      p_wraps: null,
    });
    expect(discovered).toMatchObject({ groupId: restart.groupId, created: false });
  });

  it("rejects nudges on a closed pair without writing events", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const first = await openDm(ana, bruno);
    await closeDm(first.groupId);
    const before = await groupFacts(first.groupId);

    const refusal = await expectRpcError(
      authenticateAs(ana).rpc("send_nudge", { p_group_id: first.groupId, p_user_id: bruno.id }),
    );
    expect(refusal).toBe("dm_closed");
    expect(await groupFacts(first.groupId)).toEqual(before);
  });

  it("reports dmState declined to the old accepter and normal on the fresh pair", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const closed = await openDm(ana, bruno);
    await closeDm(closed.groupId);

    const closedMeta = await readFixtureMetadata(authenticateAs(ana), closed.groupId);
    expect(closedMeta).toMatchObject({ dmState: "declined" });

    const fresh = await openDm(bruno, ana);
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

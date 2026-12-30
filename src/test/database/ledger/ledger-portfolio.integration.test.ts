import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeAllGroups,
  type AllGroups,
  type AllGroupsChange,
  type AllGroupsEntry,
  type KnownGroup,
} from "@/conversations/infrastructure/all-groups-wire";
import { decodeGroupExpenseContents, decodeLedgerSince } from "@/ledger/infrastructure/ledger-wire";
import { readFixtureMetadata, sendFixtureMessage } from "@/test/chat-fixture";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import {
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

const DIGEST = /^[0-9a-f]{32}$/;
const ROW = { groupId: "5f0c2a7e-3b1d-4e8a-9c6f-1a2b3c4d5e6f", afterSeq: 0, digest: "0".repeat(32) };
const VALID_ARGS = { p_known: [ROW], p_fact_limit: 100, p_chat_version: 1 };

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const clientOf = async (user: TestUser) => (await createE2eeActor(user)).client;

function knownGroups(groupIds: string[]): KnownGroup[] {
  return groupIds.map((groupId) => ({ groupId, afterSeq: 0, digest: null }));
}

function portfolio(client: SupabaseClient<Database>, known: KnownGroup[], factLimit = 100): Promise<AllGroups> {
  return rpcDecoded(
    client,
    "get_ledger_portfolio_since",
    {
      p_known: known,
      p_fact_limit: factLimit,
      p_chat_version: 1,
      p_fact_version: 2,
    },
    decodeAllGroups,
  );
}

function ledgerSince(client: SupabaseClient<Database>, groupId: string, afterSeq: number, limit: number) {
  return rpcDecoded(
    client,
    "get_ledger_since",
    {
      p_group_id: groupId,
      p_after_seq: afterSeq,
      p_limit: limit,
      p_fact_version: 2,
    },
    decodeLedgerSince,
  );
}

function entryOf(result: AllGroups, groupId: string): AllGroupsEntry {
  const group = result.groups.find((candidate) => candidate.groupId === groupId);
  if (!group) throw new Error(`${groupId} is missing from the portfolio`);
  return group;
}

function changeOf(group: AllGroupsEntry): AllGroupsChange {
  if (group.change === null) throw new Error(`${group.groupId} came back unchanged`);
  return group.change;
}

function cursorOf(result: AllGroups, groupId: string): number {
  return changeOf(entryOf(result, groupId)).ledger.ledgerVersion;
}

describe.skipIf(!isIntegrationTestReady)("ledger portfolio", () => {
  it("returns every accepted group in one call with its metadata, ledger page and content heads", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const g1 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const g2 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const g3 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    const lunches = [g1, g2, g3].map((groupId) => lunchExpense(groupId, [ana.id, bruno.id]));
    for (const lunch of lunches) await anaActor.createExpense(lunch);
    await sendFixtureMessage(bruno, { groupId: g2, text: "Paguei o almoço" });

    const result = await portfolio(anaActor.client, knownGroups([g1, g2, g3]));
    const expected = await Promise.all(
      [...lunches]
        .sort((a, b) => (a.groupId < b.groupId ? -1 : 1))
        .map(async ({ groupId, expenseId }) => ({
          groupId,
          digest: expect.stringMatching(DIGEST),
          currentEpoch: 1,
          change: {
            metadata: await readFixtureMetadata(anaActor.client, groupId),
            ledger: await ledgerSince(anaActor.client, groupId, 0, 100),
            contents: await rpcDecoded(
              anaActor.client,
              "get_expense_content_versions",
              {
                p_group_id: groupId,
                p_versions: [{ expenseId, versionNo: 1 }],
              },
              decodeGroupExpenseContents,
            ),
          },
        })),
    );
    expect(result).toEqual({ groups: expected });
  });

  it("answers unchanged groups without a payload and returns only the delta past each cursor", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const g1 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const g2 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const g3 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    for (const groupId of [g1, g2, g3]) await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    const first = await portfolio(anaActor.client, knownGroups([g1, g2, g3]));
    const stored = [g1, g2, g3].map((groupId) => ({
      groupId,
      afterSeq: cursorOf(first, groupId),
      digest: entryOf(first, groupId).digest,
    }));
    expect(await portfolio(anaActor.client, stored)).toEqual({
      groups: first.groups.map((group) => ({ ...group, change: null })),
    });

    await sendFixtureMessage(bruno, { groupId: g1, text: "Bora?" });
    const latest = lunchExpense(g3, [ana.id, bruno.id]);
    await anaActor.createExpense(latest);
    const moved = await portfolio(anaActor.client, stored);

    expect(changeOf(entryOf(moved, g1))).toMatchObject({
      metadata: { lastMessage: { senderId: bruno.id } },
      ledger: { facts: [], ledgerVersion: cursorOf(first, g1) },
      contents: [],
    });
    expect(entryOf(moved, g2).change).toBeNull();
    const g3Ledger = await ledgerSince(anaActor.client, g3, cursorOf(first, g3), 100);
    expect(g3Ledger.facts).toHaveLength(1);
    expect(changeOf(entryOf(moved, g3))).toEqual({
      metadata: await readFixtureMetadata(anaActor.client, g3),
      ledger: g3Ledger,
      contents: await rpcDecoded(
        anaActor.client,
        "get_expense_content_versions",
        {
          p_group_id: g3,
          p_versions: [{ expenseId: latest.expenseId, versionNo: 1 }],
        },
        decodeGroupExpenseContents,
      ),
    });

    const ahead = await portfolio(anaActor.client, [
      { groupId: g2, afterSeq: cursorOf(first, g2) + 5, digest: entryOf(first, g2).digest },
    ]);
    const aheadChange = changeOf(entryOf(ahead, g2));
    expect(aheadChange.ledger.facts).toEqual([]);
    expect(aheadChange.ledger.ledgerVersion).toBeLessThan(cursorOf(first, g2) + 5);
  });

  it("returns no groups to a user who belongs to none of them", async () => {
    const [ana, bruno, diego] = await createTestUsers(3);
    const g1 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const g2 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const g3 = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const diegoClient = await clientOf(diego);
    expect(await portfolio(diegoClient, knownGroups([g1, g2, g3]))).toEqual({ groups: [] });
    expect(await portfolio(diegoClient, [])).toEqual({ groups: [] });
  });

  it("hides a pending invitation even though the invitee can read that group's metadata", async () => {
    const [ana, carla] = await createTestUsers(2);
    const g4 = await createKeyedGroup({ owner: ana, accepted: [], invited: [carla] });
    const carlaClient = await clientOf(carla);
    expect(await readFixtureMetadata(carlaClient, g4)).toMatchObject({ group: { id: g4 } });
    expect(await portfolio(carlaClient, knownGroups([g4]))).toEqual({ groups: [] });
  });

  it("drops declined, removed and departed groups", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const kept = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const declined = await createKeyedGroup({ owner: ana, accepted: [], invited: [carla] });
    const removed = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const departed = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaClient = await clientOf(ana);
    const brunoClient = await clientOf(bruno);
    const carlaClient = await clientOf(carla);
    expect((await carlaClient.rpc("decline_invitation", { p_group_id: declined })).error).toBeNull();
    expect((await anaClient.rpc("remove_member", { p_group_id: removed, p_user_id: bruno.id })).error).toBeNull();
    expect((await brunoClient.rpc("leave_group", { p_group_id: departed })).error).toBeNull();

    expect(await portfolio(carlaClient, knownGroups([declined]))).toEqual({ groups: [] });
    const brunoView = await portfolio(brunoClient, knownGroups([removed, departed, kept]));
    expect(brunoView.groups.map(({ groupId }) => groupId)).toEqual([kept]);
  });

  it("pages facts by the requested limit and reports hasMore", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    const page = await ledgerSince(anaActor.client, groupId, 0, 2);
    expect(page.hasMore).toBe(true);
    const result = await portfolio(anaActor.client, knownGroups([groupId]), 2);
    expect(changeOf(entryOf(result, groupId)).ledger).toEqual(page);
  });

  describe("argument validation", () => {
    let client: SupabaseClient<Database>;

    beforeAll(async () => {
      const [ana] = await createTestUsers(1);
      client = await clientOf(ana);
    });

    it.each([
      { name: "a chat version other than 1", overrides: { p_chat_version: 2 } },
      { name: "a fact limit of 0", overrides: { p_fact_limit: 0 } },
      { name: "a fact limit above 500", overrides: { p_fact_limit: 501 } },
      { name: "a null fact limit", overrides: { p_fact_limit: null } },
      { name: "p_known as an object", overrides: { p_known: {} } },
      { name: "a null p_known", overrides: { p_known: null } },
      { name: "an element with an extra key", overrides: { p_known: [{ ...ROW, extra: true }] } },
      { name: "an element without a digest", overrides: { p_known: [{ groupId: ROW.groupId, afterSeq: 0 }] } },
      { name: "an uppercase group id", overrides: { p_known: [{ ...ROW, groupId: ROW.groupId.toUpperCase() }] } },
      { name: "a negative afterSeq", overrides: { p_known: [{ ...ROW, afterSeq: -1 }] } },
      { name: "a fractional afterSeq", overrides: { p_known: [{ ...ROW, afterSeq: 1.5 }] } },
      { name: "a string afterSeq", overrides: { p_known: [{ ...ROW, afterSeq: "1" }] } },
      { name: "a 31-character digest", overrides: { p_known: [{ ...ROW, digest: "0".repeat(31) }] } },
      { name: "an uppercase digest", overrides: { p_known: [{ ...ROW, digest: "A".repeat(32) }] } },
      { name: "a duplicate group id", overrides: { p_known: [ROW, ROW] } },
      {
        name: "more than 1000 groups",
        overrides: { p_known: Array.from({ length: 1001 }, () => ({ ...ROW, groupId: crypto.randomUUID() })) },
      },
    ])("rejects $name with invalid_argument", async ({ overrides }) => {
      const code = await expectRpcError(
        client.rpc("get_ledger_portfolio_since", { ...VALID_ARGS, ...overrides } as never),
      );
      expect(code).toBe("invalid_argument");
    });
  });

  it("denies the anonymous role", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const denied = await expectRpcError(
      anonClient().rpc("get_ledger_portfolio_since", {
        p_known: knownGroups([groupId]),
        p_fact_limit: 100,
        p_chat_version: 1,
      }),
    );
    expect(denied).toMatch(/permission denied/i);
  });
});

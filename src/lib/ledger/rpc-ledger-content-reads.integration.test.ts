import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type AppendVersionResult,
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
  ZERO_PREV_HASH,
} from "@/lib/ledger/rpc-ledger-facts-test-support";
import { createAcceptedGroupBySql, createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import {
  authenticateAs,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";

interface ContentRow {
  expenseId: string;
  groupId?: string;
  versionNo: number;
  epoch: number;
  contentCt: string;
  createdAt: string;
}

interface HistoryRow {
  expenseId: string;
  seq: number;
  versionNo: number;
  lifecycle: string;
  moneyCt: string;
  contentCt: string;
  contentHash: string;
  prevHash: string;
  signature: string;
  participantUserIds: string[];
  guestIds: string[];
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let carla: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    const users = await setupLedgerFactUsers();
    ({ alice, bruno, carla, aliceClient, brunoClient, carlaClient } = users);
  });

  describe("content reads", () => {
    it("pages current-version contents in reverse order with cursors", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const editedContent = hex(128);
      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          participants,
          contentCt: editedContent,
          versionHash: hex(32),
          expenseId: first.expenseId,
          versionNo: 2,
          expected: 1,
        }),
      );

      const pageOne = await rpcOk<ContentRow[]>(aliceClient, "get_expense_contents", {
        p_group_id: groupId,
        p_before_created_at: null,
        p_before_id: null,
        p_limit: 2,
      });
      expect(pageOne).toHaveLength(2);

      const orderedIds = await withPg(async (db) =>
        (
          await db.query<{ id: string }>(
            "select id from public.ledger_expenses where group_id = $1 order by created_at desc, id desc",
            [groupId],
          )
        ).rows,
      );
      expect(pageOne.map((row) => row.expenseId)).toEqual(orderedIds.slice(0, 2).map((row) => row.id));

      const pageTwo = await rpcOk<ContentRow[]>(aliceClient, "get_expense_contents", {
        p_group_id: groupId,
        p_before_created_at: pageOne[pageOne.length - 1].createdAt,
        p_before_id: pageOne[pageOne.length - 1].expenseId,
        p_limit: 2,
      });
      expect(pageTwo.map((row) => row.expenseId)).toEqual(orderedIds.slice(2).map((row) => row.id));

      const editedRow = pageTwo.find((row) => row.expenseId === first.expenseId);
      expect(editedRow).toMatchObject({ versionNo: 2, contentCt: editedContent });
      expect(new Set([...pageOne, ...pageTwo]).size).toBe(3);

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("get_expense_contents", {
              p_group_id: groupId,
              p_before_created_at: null,
              p_before_id: null,
              p_limit: 2,
            }),
          ),
        ),
      ).resolves.toBe("not_a_member");
    });

    it("returns my contents across groups only where I am creator or participant", async () => {
      const ownGroup = await createAcceptedGroupBySql(alice, [bruno]);
      const participationGroup = await createAcceptedGroupBySql(bruno, [alice, carla]);
      const otherGroup = await createAcceptedGroupBySql(carla, [bruno]);

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(ownGroup, { participants: sortedIds([alice.id, bruno.id]) }),
      );
      await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(participationGroup, { participants: sortedIds([bruno.id, alice.id, carla.id]) }),
      );
      await rpcOk<AppendVersionResult>(
        carlaClient,
        "append_expense_version",
        versionArgs(otherGroup, { participants: sortedIds([carla.id, bruno.id]) }),
      );

      const mine = await rpcOk<ContentRow[]>(aliceClient, "get_my_expense_contents", {
        p_before_created_at: null,
        p_before_id: null,
        p_limit: 50,
      });
      const inScope = mine.filter(
        (row) => row.groupId === ownGroup || row.groupId === participationGroup || row.groupId === otherGroup,
      );
      const mineIds = new Set(inScope.map((row) => row.expenseId));
      const allIds = await withPg(async (db) =>
        (
          await db.query<{ id: string; group_id: string }>(
            "select e.id::text, e.group_id::text from public.ledger_expenses e where e.group_id in ($1, $2, $3)",
            [ownGroup, participationGroup, otherGroup],
          )
        ).rows,
      );
      const expected = new Set(
        allIds
          .filter((row) => row.group_id !== otherGroup)
          .map((row) => row.id),
      );
      expect(mineIds).toEqual(expected);
      expect(mine.every((row) => typeof row.groupId === "string")).toBe(true);
    });

    it("pages my contents with the cursor and never repeats page one", async () => {
      const [owner, peer] = await createTestUsers(2);
      const groupId = await createAcceptedGroupBySql(owner, [peer]);
      const client = authenticateAs(owner);
      const participants = sortedIds([owner.id, peer.id]);
      for (let i = 0; i < 3; i += 1) {
        await rpcOk<AppendVersionResult>(
          client,
          "append_expense_version",
          versionArgs(groupId, { participants }),
        );
      }

      const pageOne = await rpcOk<ContentRow[]>(client, "get_my_expense_contents", {
        p_before_created_at: null,
        p_before_id: null,
        p_limit: 2,
      });
      const ownOne = pageOne.filter((row) => row.groupId === groupId);
      expect(ownOne).toHaveLength(2);

      const orderedIds = await withPg(async (db) =>
        (
          await db.query<{ id: string }>(
            "select id::text as id from public.ledger_expenses where group_id = $1 " +
              "order by created_at desc, id desc",
            [groupId],
          )
        ).rows,
      );
      expect(ownOne.map((row) => row.expenseId)).toEqual(orderedIds.slice(0, 2).map((row) => row.id));

      const cursor = pageOne[pageOne.length - 1];
      const pageTwo = await rpcOk<ContentRow[]>(client, "get_my_expense_contents", {
        p_before_created_at: cursor.createdAt,
        p_before_id: cursor.expenseId,
        p_limit: 2,
      });
      const ownTwo = pageTwo.filter((row) => row.groupId === groupId);
      expect(ownTwo.map((row) => row.expenseId)).toEqual([orderedIds[2].id]);
      expect(new Set([...ownOne, ...ownTwo]).size).toBe(3);
    });

    it("stops listing a group's expenses once I am removed from it", async () => {
      const groupId = await createKeyedGroup({ owner: bruno, accepted: [alice], name: "Saiu do grupo" });
      await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      const before = await rpcOk<ContentRow[]>(aliceClient, "get_my_expense_contents", {
        p_before_created_at: null,
        p_before_id: null,
        p_limit: 50,
      });
      expect(before.some((row) => row.groupId === groupId)).toBe(true);

      await withPg(async (db) => {
        await db.query("delete from public.group_members where group_id = $1 and user_id = $2", [
          groupId,
          alice.id,
        ]);
      });

      const after = await rpcOk<ContentRow[]>(aliceClient, "get_my_expense_contents", {
        p_before_created_at: null,
        p_before_id: null,
        p_limit: 50,
      });
      expect(after.every((row) => row.groupId !== groupId)).toBe(true);
    });

    it("returns the full version history with money and content ciphertexts", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const expenseId = randomUUID();
      const v1Hash = hex(32);
      const v1Prev = ZERO_PREV_HASH;
      const v2Hash = hex(32);

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, participants, versionHash: v1Hash, prevHash: v1Prev }),
      );
      await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash: v2Hash,
          prevHash: v1Hash,
        }),
      );

      const history = await rpcOk<HistoryRow[]>(aliceClient, "get_expense_history", {
        p_expense_id: expenseId,
      });
      expect(history.map((row) => row.versionNo)).toEqual([1, 2]);
      expect(history[0].prevHash).toBe(ZERO_PREV_HASH);
      expect(history[1].prevHash).toBe(v1Hash);
      expect(history[0].contentCt).toMatch(/^\\x[0-9a-f]+$/);
      expect(history.every((row) => row.moneyCt.startsWith("\\x"))).toBe(true);
      expect(history.every((row) => row.seq > 0)).toBe(true);

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("get_expense_history", { p_expense_id: expenseId }),
          ),
        ),
      ).resolves.toBe("not_a_member");

      await expect(
        expectRpcError(
          Promise.resolve(aliceClient.rpc("get_expense_history", { p_expense_id: randomUUID() })),
        ),
      ).resolves.toBe("not_a_member");
    });
  });
});

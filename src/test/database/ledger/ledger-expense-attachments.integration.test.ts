import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type AppendVersionResult,
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
} from "@/test/rpc-ledger-facts-test-support";
import { createAcceptedGroupBySql } from "@/test/e2ee-actor-fixtures";
import { expectRpcError, withPg, type TestUser } from "@/test/integration-helpers";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;

  beforeAll(async () => {
    const users = await setupLedgerFactUsers();
    ({ alice, bruno, aliceClient, brunoClient } = users);
  });

  describe("append_expense_version", () => {
    it("reserves assignment room ids as expense client ids", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const roomId = randomUUID();

      await withPg(async (db) => {
        await db.query(
          "insert into public.assignment_rooms (id, host_user_id, group_target, header_ct, summary_ct) values ($1, $2, '{\"kind\":\"new\"}', decode(repeat('00', 32), 'hex'), decode(repeat('00', 32), 'hex'))",
          [roomId, bruno.id],
        );
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { clientId: roomId, participants })),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await withPg(async (db) => {
        await db.query("update public.assignment_rooms set status = 'closed', closed_at = now() where id = $1", [
          roomId,
        ]);
      });

      const closedHostArgs = versionArgs(groupId, { clientId: roomId, participants });
      await expect(
        expectRpcError(Promise.resolve(brunoClient.rpc("append_expense_version", closedHostArgs))),
      ).resolves.toBe("invalid_argument");
    });

    it("keeps receipt digests unique per creator", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const digest = hex(32);

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants, receiptDigest: digest })),
          ),
        ),
      ).resolves.toBe("duplicate_receipt");

      const otherCreator = await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );
      expect(otherCreator.versionNo).toBe(1);
    });

    it("maps a restore colliding with an active receipt to duplicate_receipt", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const digest = hex(32);

      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: first.expenseId,
          versionNo: 2,
          expected: 1,
          lifecycle: "deleted",
          participants,
        }),
      );
      const second = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, receiptDigest: digest }),
      );
      expect(second.versionNo).toBe(1);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: first.expenseId,
                versionNo: 3,
                expected: 2,
                lifecycle: "active",
                participants,
              }),
            ),
          ),
        ),
      ).resolves.toBe("duplicate_receipt");

      const states = await withPg(
        async (db) =>
          (
            await db.query<{ status: string }>(
              "select status::text as status from public.ledger_expenses " +
                "where creator_id = $1 and receipt_digest = $2 order by created_at, id",
              [alice.id, digest],
            )
          ).rows,
      );
      expect(states.map((row) => row.status)).toEqual(["deleted", "active"]);
    });

    it("registers a guest id once for the whole group and rejects it in another group or as a user id", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const otherGroup = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const guestId = randomUUID();
      for (const guestIds of [
        [guestId, guestId],
        sortedIds([guestId, randomUUID()]).reverse(),
        Array.from({ length: 49 }, () => randomUUID()).sort(),
      ]) {
        await expect(
          expectRpcError(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                participants,
                guestIds,
              }),
            ),
          ),
        ).resolves.toBe("invalid_argument");
      }

      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, guestIds: [guestId] }),
      );

      const guestRows = await withPg(
        async (db) =>
          (
            await db.query<{ group_id: string; created_in_expense_id: string }>(
              "select group_id::text, created_in_expense_id::text from public.ledger_guests where id = $1",
              [guestId],
            )
          ).rows,
      );
      expect(guestRows[0]).toMatchObject({ group_id: groupId, created_in_expense_id: created.expenseId });

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          guestIds: [guestId],
        }),
      );
      const second = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants, guestIds: [guestId] }),
      );
      expect(second).toMatchObject({ versionNo: 1 });
      const guestCount = await withPg(
        async (db) =>
          (
            await db.query<{ count: string }>(
              "select count(*)::text as count from public.ledger_guests where id = $1",
              [guestId],
            )
          ).rows,
      );
      expect(guestCount[0].count).toBe("1");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(otherGroup, { participants, guestIds: [guestId] })),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(otherGroup, { participants, guestIds: [bruno.id] })),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("latches shared financial history only when others can see the expense", async () => {
      const soloGroup = await createAcceptedGroupBySql(alice, []);
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(soloGroup, { participants: [alice.id] }),
      );

      const sharedGroup = await createAcceptedGroupBySql(alice, [bruno]);
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(sharedGroup, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      const latches = await withPg(
        async (db) =>
          (
            await db.query<{ solo: string | null; shared: string | null }>(
              "select " +
                "(select financial_history_shared_at::text from public.groups where id = $1) as solo, " +
                "(select financial_history_shared_at::text from public.groups where id = $2) as shared",
              [soloGroup, sharedGroup],
            )
          ).rows,
      );
      expect(latches[0].solo).toBeNull();
      expect(latches[0].shared).not.toBeNull();
    });
  });
});

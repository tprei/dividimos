import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  anonymousClient,
  type AppendVersionResult,
  sha256Hex,
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
  ZERO_PREV_HASH,
} from "@/lib/ledger/rpc-ledger-facts-test-support";
import { createAcceptedGroupBySql, createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { expectRpcError, withPg, type TestUser } from "@/test/integration-helpers";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    const users = await setupLedgerFactUsers();
    ({ alice, bruno, aliceClient, brunoClient, carlaClient } = users);
  });

  describe("append_expense_version", () => {
    it("creates version 1 with a server-computed content hash, seq and event", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const contentCt = hex(128);
      const versionHash = hex(32);

      const result = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          participants: sortedIds([alice.id, bruno.id]),
          contentCt,
          versionHash,
        }),
      );

      expect(result.expenseId).toBeDefined();
      expect(result.versionNo).toBe(1);
      expect(result.eventId).not.toBeNull();
      expect(result.ledgerVersion).toBeGreaterThan(0);

      const rows = await withPg(async (db) => {
        const expenses = await db.query<{ status: string; current_version_no: number; creator_id: string }>(
          "select status::text, current_version_no, creator_id from public.ledger_expenses where id = $1",
          [result.expenseId],
        );
        const versions = await db.query<{ seq: string; content_hash: string; group_version: string }>(
          "select v.seq::text, v.content_hash::text, g.ledger_version::text as group_version " +
            "from public.ledger_expense_versions v join public.groups g on g.id = v.group_id " +
            "where v.expense_id = $1 and v.version_no = 1",
          [result.expenseId],
        );
        const events = await db.query<{ kind: string; ledger_expense_id: string; payload: unknown }>(
          "select kind::text, ledger_expense_id::text, payload from public.group_events where group_id = $1 order by id desc limit 1",
          [groupId],
        );
        return { expenses: expenses.rows, versions: versions.rows, events: events.rows };
      });

      expect(rows.expenses[0]).toMatchObject({ status: "active", current_version_no: 1, creator_id: alice.id });
      expect(rows.versions[0].seq).toBe(result.ledgerVersion.toString());
      expect(rows.versions[0].group_version).toBe(result.ledgerVersion.toString());
      expect(rows.versions[0].content_hash).toBe(sha256Hex(contentCt));
      expect(rows.events[0]).toMatchObject({ kind: "expense_created", ledger_expense_id: result.expenseId, payload: {} });
    });

    it("appends the next version from a participant and emits expense_edited", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      const second = await rpcOk<AppendVersionResult>(
        brunoClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          participants: sortedIds([alice.id, bruno.id]),
          prevHash: ZERO_PREV_HASH,
        }),
      );

      expect(second.versionNo).toBe(2);
      expect(second.ledgerVersion).toBeGreaterThan(created.ledgerVersion);

      const rows = await withPg(async (db) =>
        (
          await db.query<{ kind: string; current_version_no: number }>(
            "select e.kind::text, x.current_version_no from " +
              "(select current_version_no from public.ledger_expenses where id = $1) x, " +
              "lateral (select kind from public.group_events where group_id = $2 order by id desc limit 1) e",
            [created.expenseId, groupId],
          )
        ).rows,
      );
      expect(rows[0]).toMatchObject({ kind: "expense_edited", current_version_no: 2 });
    });

    it("mirrors delete and restore lifecycle through versions and events", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          lifecycle: "deleted",
          participants: sortedIds([alice.id, bruno.id]),
        }),
      );

      const deleted = await withPg(async (db) =>
        (
          await db.query<{ status: string; deleted_at: string | null }>(
            "select status::text, deleted_at::text from public.ledger_expenses where id = $1",
            [created.expenseId],
          )
        ).rows,
      );
      expect(deleted[0].status).toBe("deleted");
      expect(deleted[0].deleted_at).not.toBeNull();

      const restored = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 3,
          expected: 2,
          lifecycle: "active",
          participants: sortedIds([alice.id, bruno.id]),
        }),
      );
      expect(restored.versionNo).toBe(3);

      const kinds = await withPg(async (db) =>
        (
          await db.query<{ kinds: string[] }>(
            "select array_agg(kind::text order by id) as kinds from (select kind, id from public.group_events where group_id = $1 order by id desc limit 3) e",
            [groupId],
          )
        ).rows,
      );
      expect(kinds[0].kinds).toEqual(["expense_created", "expense_deleted", "expense_restored"]);
    });

    it("denies anonymous, non-member and invited-only authors", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const anonymous = await anonymousClient().rpc("append_expense_version", versionArgs(groupId, { participants: [alice.id] }));
      expect(anonymous.error?.message).toMatch(/permission denied/i);

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("append_expense_version", versionArgs(groupId, { participants: [alice.id] })),
          ),
        ),
      ).resolves.toBe("not_a_member");

      const invitedGroup = await createKeyedGroup({ owner: alice, accepted: [], invited: [bruno], name: "Só convidado" });

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc(
              "append_expense_version",
              versionArgs(invitedGroup, { participants: sortedIds([alice.id, bruno.id]) }),
            ),
          ),
        ),
      ).resolves.toBe("not_a_member");
    });

    it("rejects stale epochs and pending rotations", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants, epoch: 2 })),
          ),
        ),
      ).resolves.toBe("stale_epoch");

      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      });
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants, epoch: 1 })),
          ),
        ),
      ).resolves.toBe("epoch_rotation_required");
      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = null where id = $1", [groupId]);
      });
    });

    it("rejects a superseded author generation and unsupported schema versions", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, generation: 7 }),
            ),
          ),
        ),
      ).resolves.toBe("stale_account_key");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, schemaVersion: 2 }),
            ),
          ),
        ),
      ).resolves.toBe("unsupported_schema");
    });

    it("enforces ciphertext and hash size caps", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, moneyCt: hex(4097) }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, contentCt: hex(65537) }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", {
              ...versionArgs(groupId, { participants }),
              p_prev_hash: hex(31),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", {
              ...versionArgs(groupId, { participants }),
              p_signature: hex(63),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", {
              ...versionArgs(groupId, { participants }),
              p_version_hash: hex(33),
            }),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants, receiptDigest: hex(31) }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("requires sorted distinct participant ids within the cap", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);

      const [smaller, larger] = alice.id < bruno.id ? [alice.id, bruno.id] : [bruno.id, alice.id];
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: [larger, smaller] }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: [alice.id, alice.id] }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_expense_version", versionArgs(groupId, { participants: [] })),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      const fiftyOne = sortedIds(
        Array.from({ length: 51 }, (_, i) =>
          i < 2 ? [alice.id, bruno.id][i] : randomUUID(),
        ),
      );
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: fiftyOne }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("requires the creator inside version 1 participants", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: [bruno.id] }),
            ),
          ),
        ),
      ).resolves.toBe("creator_not_participant");
    });

    it("raises stale_version for slot and expectation mismatches", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 2,
                participants,
              }),
            ),
          ),
        ),
      ).resolves.toBe("stale_version");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 3,
                expected: 1,
                participants,
              }),
            ),
          ),
        ),
      ).resolves.toBe("stale_version");

      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: created.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash: hex(32),
        }),
      );
      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 1,
                participants,
                versionHash: hex(32),
              }),
            ),
          ),
        ),
      ).resolves.toBe("stale_version");
    });

    it("replays an identical version as a stored ack without a new event", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const expenseId = randomUUID();
      const versionHash = hex(32);

      const base = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, participants }),
      );

      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: base.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash,
        }),
      );
      expect(first.eventId).not.toBeNull();
      await withPg(async (db) => {
        await db.query("update public.groups set ledger_version = ledger_version + 1 where id = $1", [groupId]);
      });

      const retry = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          expenseId: base.expenseId,
          versionNo: 2,
          expected: 1,
          participants,
          versionHash,
        }),
      );

      const counts = await withPg(async (db) =>
        (
          await db.query<{ versions: string; events: string }>(
            "select " +
              "(select count(*) from public.ledger_expense_versions where expense_id = $1)::text as versions, " +
              "(select count(*) from public.group_events where group_id = $2)::text as events",
            [base.expenseId, groupId],
          )
        ).rows,
      );
      expect(retry.eventId).toBeNull();
      expect(retry.versionNo).toBe(2);
      expect(retry.ledgerVersion).toBe(first.ledgerVersion);
      expect(counts[0]).toMatchObject({ versions: "2", events: "2" });
    });

    it("acks freshly sealed version 1 replays only for the original active identity", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const expenseId = randomUUID();
      const clientId = randomUUID();

      const first = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, clientId, participants }),
      );
      expect(first.eventId).not.toBeNull();
      await withPg(async (db) => {
        await db.query("update public.groups set ledger_version = ledger_version + 1 where id = $1", [groupId]);
      });

      const replay = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, clientId, participants }),
      );
      expect(replay.eventId).toBeNull();
      expect(replay.expenseId).toBe(expenseId);
      expect(replay.versionNo).toBe(1);
      expect(replay.ledgerVersion).toBe(first.ledgerVersion);
      const retryArgs = versionArgs(groupId, { expenseId, clientId, participants });
      const otherGroup = await createAcceptedGroupBySql(alice, [bruno]);
      const wrongGroup = versionArgs(otherGroup, { expenseId, clientId, participants });
      await expect(expectRpcError(Promise.resolve(brunoClient.rpc("append_expense_version", retryArgs))))
        .resolves.toBe("invalid_argument");
      await expect(expectRpcError(Promise.resolve(aliceClient.rpc("append_expense_version", wrongGroup))))
        .resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { clientId, participants }),
            ),
          ),
        ),
      ).resolves.toBe("invalid_argument");

      await rpcOk(aliceClient, "append_expense_version",
        versionArgs(groupId, { expenseId, versionNo: 2, expected: 1, participants, lifecycle: "deleted" }));
      await expect(expectRpcError(Promise.resolve(aliceClient.rpc("append_expense_version", retryArgs))))
        .resolves.toBe("expense_deleted");
    });
  });
});

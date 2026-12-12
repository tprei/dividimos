import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  anonymousClient,
  type AppendVersionResult,
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
} from "@/lib/ledger/rpc-ledger-facts-test-support";
import {
  settlementArgs,
  type SettlementResult,
  type VoidResult,
} from "@/lib/ledger/rpc-ledger-settlement-test-support";
import { createAcceptedGroupBySql } from "@/test/e2ee-actor-fixtures";
import { authenticateAs, expectRpcError, withPg, type TestUser } from "@/test/integration-helpers";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let carla: TestUser;
  let dora: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    const users = await setupLedgerFactUsers();
    ({ alice, bruno, carla, dora, aliceClient, brunoClient, carlaClient } = users);
  });

  describe("append_settlement_void", () => {
    async function recordSettlement(groupId: string): Promise<string> {
      const result = await rpcOk<SettlementResult>(
        brunoClient,
        "append_settlement",
        settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
      );
      return result.settlementId;
    }

    it("voids by a user party and stores the void fact", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const settlementId = await recordSettlement(groupId);

      const result = await rpcOk<VoidResult>(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });
      expect(result.eventId).not.toBeNull();

      const rows = await withPg(async (db) =>
        (
          await db.query<{ void_seq: string; void_author_id: string; event_kind: string | null }>(
            "select s.void_seq::text, s.void_author_id::text, e.kind::text as event_kind " +
              "from public.ledger_settlements s " +
              "left join lateral (select kind from public.group_events where ledger_settlement_id = s.id and kind = 'settlement_voided') e on true " +
              "where s.id = $1",
            [settlementId],
          )
        ).rows,
      );
      expect(rows[0].void_seq).toBe(result.ledgerVersion.toString());
      expect(rows[0].void_author_id).toBe(alice.id);
      expect(rows[0].event_kind).toBe("settlement_voided");
    });

    it("denies non-parties, non-members, double voids and stale generations", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno, carla]);
      const settlementId = await recordSettlement(groupId);
      const args = { p_settlement_id: settlementId, p_author_generation: 1, p_signature: hex(64) };
      const anonymous = await anonymousClient().rpc("append_settlement_void", args);
      expect(anonymous.error?.message).toMatch(/permission denied/i);
      await expect(expectRpcError(Promise.resolve(authenticateAs(dora).rpc("append_settlement_void", args))))
        .resolves.toBe("not_a_member");
      await expect(expectRpcError(Promise.resolve(aliceClient.rpc("append_settlement_void", { ...args, p_signature: hex(63) }))))
        .resolves.toBe("invalid_argument");

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("not_party");

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc("append_settlement_void", {
              p_settlement_id: randomUUID(),
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("settlement_not_found");

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 4,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("stale_account_key");

      await rpcOk<VoidResult>(aliceClient, "append_settlement_void", {
        p_settlement_id: settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            brunoClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("settlement_voided");
    });

    it("keeps refusing voids from members who left", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const settlementId = await recordSettlement(groupId);

      await withPg(async (db) => {
        await db.query("delete from public.group_members where group_id = $1 and user_id = $2", [
          groupId,
          alice.id,
        ]);
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("not_a_member");
    });

    it("lets the guest's claimer void settlements recorded before the claim", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno, carla]);
      const guestId = randomUUID();
      await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, {
          participants: sortedIds([alice.id, bruno.id]),
          guestIds: [guestId],
        }),
      );

      const settled = await rpcOk<SettlementResult>(
        aliceClient,
        "append_settlement",
        settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
      );
      expect(settled.eventId).not.toBeNull();

      await withPg(async (db) => {
        const seq = await db.query<{ seq: string }>(
          "select public.next_ledger_seq($1::uuid)::text as seq",
          [groupId],
        );
        await db.query(
          "update public.ledger_guests set claimed_by = $1, claimed_at = now(), claimed_seq = $2::bigint where id = $3",
          [carla.id, seq.rows[0].seq, guestId],
        );
      });

      const result = await rpcOk<VoidResult>(carlaClient, "append_settlement_void", {
        p_settlement_id: settled.settlementId,
        p_author_generation: 1,
        p_signature: hex(64),
      });
      expect(result.eventId).not.toBeNull();

      const rows = await withPg(async (db) =>
        (
          await db.query<{ void_author_id: string; event_kind: string | null }>(
            "select s.void_author_id::text, e.kind::text as event_kind " +
              "from public.ledger_settlements s " +
              "left join lateral (select kind from public.group_events where ledger_settlement_id = s.id and kind = 'settlement_voided') e on true " +
              "where s.id = $1",
            [settled.settlementId],
          )
        ).rows,
      );
      expect(rows[0]).toMatchObject({ void_author_id: carla.id, event_kind: "settlement_voided" });
    });

    it("refuses voids while an epoch rotation is required", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const settlementId = await recordSettlement(groupId);

      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      });

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc("append_settlement_void", {
              p_settlement_id: settlementId,
              p_author_generation: 1,
              p_signature: hex(64),
            }),
          ),
        ),
      ).resolves.toBe("epoch_rotation_required");
    });
  });
});

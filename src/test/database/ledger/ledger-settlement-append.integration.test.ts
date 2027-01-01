import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendVersion, setupLedgerFactUsers, sortedIds } from "@/test/rpc-ledger-facts-test-support";
import {
  appendSettlement,
  settlementArgs,
  type SettlementResult,
  voidArgs,
  type VoidResult,
} from "@/test/rpc-ledger-settlement-test-support";
import { raceOnGroupLock } from "@/test/db-race-barrier";
import { createAcceptedGroupBySql, createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import {
  acceptInvitation,
  anonymousVisitor,
  authenticateAs,
  queryRows,
  requireGroupRotation,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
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

  describe("append_settlement", () => {
    async function setupSettlementGroup(): Promise<{
      groupId: string;
      guestId: string;
      expenseId: string;
    }> {
      const groupId = await createAcceptedGroupBySql(alice, [bruno, carla]);
      const guestId = randomUUID();
      const expenseId = randomUUID();
      await appendVersion(aliceClient, groupId, {
        expenseId,
        participants: sortedIds([alice.id, bruno.id]),
        guestIds: [guestId],
      });
      return { groupId, guestId, expenseId };
    }

    it("records a settlement between accepted parties", async () => {
      const { groupId } = await setupSettlementGroup();

      const result = await appendSettlement(brunoClient, groupId, { fromId: bruno.id, toUserId: alice.id });

      expect(result.settlementId).toBeDefined();
      expect(result.eventId).not.toBeNull();

      const rows = await queryRows<{ seq: string; author_id: string; group_version: string; event_kind: string }>(
        "select s.seq::text, s.author_id::text, g.ledger_version::text as group_version, e.kind::text as event_kind " +
          "from public.ledger_settlements s join public.groups g on g.id = s.group_id " +
          "left join lateral (select kind from public.group_events where ledger_settlement_id = s.id) e on true " +
          "where s.id = $1",
        [result.settlementId],
      );
      expect(rows[0]).toMatchObject({
        seq: result.ledgerVersion.toString(),
        author_id: bruno.id,
        group_version: result.ledgerVersion.toString(),
        event_kind: "settlement_recorded",
      });
    });

    it("lets the creditor settle from an unclaimed guest", async () => {
      const { groupId, guestId } = await setupSettlementGroup();

      const result = await appendSettlement(aliceClient, groupId, {
        fromKind: "guest",
        fromId: guestId,
        toUserId: alice.id,
      });
      expect(result.settlementId).toBeDefined();

      const row = await queryRows<{ from_kind: string }>(
        "select from_kind::text from public.ledger_settlements where id = $1",
        [result.settlementId],
      );
      expect(row[0].from_kind).toBe("guest");
    });

    it("denies non-parties and would-be guest debtors", async () => {
      const { groupId, guestId } = await setupSettlementGroup();
      const args = settlementArgs(groupId, { fromId: dora.id, toUserId: alice.id });
      const anonymous = await anonymousVisitor().rpc("append_settlement", args);
      expect(anonymous.error?.message).toMatch(/permission denied/i);
      await expect(rpcErrorCode(authenticateAs(dora), "append_settlement", args)).resolves.toBe("not_a_member");

      await expect(
        rpcErrorCode(
          carlaClient,
          "append_settlement",
          settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
        ),
      ).resolves.toBe("not_party");

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(groupId, { fromKind: "guest", fromId: alice.id, toUserId: bruno.id }),
        ),
      ).resolves.toBe("not_party");

      void guestId;
    });

    it("requires both user parties to be accepted members", async () => {
      const invitedGroup = await createKeyedGroup({
        owner: alice,
        accepted: [],
        invited: [dora],
        name: "Com convidada",
      });

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(invitedGroup, { fromId: alice.id, toUserId: dora.id }),
        ),
      ).resolves.toBe("counterparty_not_member");
    });

    it("refuses settlements from claimed guests", async () => {
      const { groupId, guestId } = await setupSettlementGroup();

      await withPg(async (db) => {
        const seq = await db.query<{ seq: string }>("select public.next_ledger_seq($1::uuid)::text as seq", [groupId]);
        await db.query(
          "update public.ledger_guests set claimed_by = $1, claimed_at = now(), claimed_seq = $2::bigint where id = $3",
          [dora.id, seq.rows[0].seq, guestId],
        );
      });

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
        ),
      ).resolves.toBe("guest_claimed");
    });

    it("rejects guest ids outside the group", async () => {
      const { groupId } = await setupSettlementGroup();

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(groupId, { fromKind: "guest", fromId: randomUUID(), toUserId: alice.id }),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("refuses guest payments once the latest version drops the guest", async () => {
      const { groupId, guestId, expenseId } = await setupSettlementGroup();
      await appendVersion(aliceClient, groupId, {
        expenseId,
        versionNo: 2,
        expected: 1,
        participants: sortedIds([alice.id, bruno.id]),
      });

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
        ),
      ).resolves.toBe("guest_not_receivable");
    });

    it("refuses guest payments once the creating expense is deleted", async () => {
      const { groupId, guestId, expenseId } = await setupSettlementGroup();
      await appendVersion(aliceClient, groupId, {
        expenseId,
        versionNo: 2,
        expected: 1,
        participants: sortedIds([alice.id, bruno.id]),
        guestIds: [guestId],
        lifecycle: "deleted",
      });

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
        ),
      ).resolves.toBe("guest_not_receivable");
    });

    it("accepts guest payments again once a later version lists the guest", async () => {
      const { groupId, guestId, expenseId } = await setupSettlementGroup();
      await appendVersion(aliceClient, groupId, {
        expenseId,
        versionNo: 2,
        expected: 1,
        participants: sortedIds([alice.id, bruno.id]),
      });
      await appendVersion(aliceClient, groupId, {
        expenseId,
        versionNo: 3,
        expected: 2,
        participants: sortedIds([alice.id, bruno.id]),
        guestIds: [guestId],
      });

      const result = await appendSettlement(aliceClient, groupId, {
        fromKind: "guest",
        fromId: guestId,
        toUserId: alice.id,
      });
      expect(result.settlementId).toBeDefined();
    });

    it("enforces epoch, generation, schema and size guards", async () => {
      const { groupId } = await setupSettlementGroup();
      const args = () => settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id });

      await expect(
        rpcErrorCode(
          brunoClient,
          "append_settlement",
          settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id, epoch: 3 }),
        ),
      ).resolves.toBe("stale_epoch");

      await expect(
        rpcErrorCode(
          brunoClient,
          "append_settlement",
          settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id, generation: 9 }),
        ),
      ).resolves.toBe("stale_account_key");

      await expect(
        rpcErrorCode(
          brunoClient,
          "append_settlement",
          settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id, schemaVersion: 2 }),
        ),
      ).resolves.toBe("unsupported_schema");

      await expect(
        rpcErrorCode(brunoClient, "append_settlement", {
          ...settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
          p_money_ct: hex(1025),
        }),
      ).resolves.toBe("invalid_argument");

      await expect(
        rpcErrorCode(brunoClient, "append_settlement", {
          ...settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
          p_signature: hex(63),
        }),
      ).resolves.toBe("invalid_argument");

      await expect(
        rpcErrorCode(
          brunoClient,
          "append_settlement",
          settlementArgs(groupId, { fromId: bruno.id, toUserId: bruno.id }),
        ),
      ).resolves.toBe("invalid_argument");

      await withPg(async (db) => {
        await db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
      });
      await expect(rpcErrorCode(brunoClient, "append_settlement", args())).resolves.toBe("epoch_rotation_required");
    });

    it("replays an operation at its original seq despite resealing, blocking and rotation", async () => {
      const { groupId } = await setupSettlementGroup();
      const operationId = randomUUID();
      const settlementId = randomUUID();
      const moneyCt = hex(32);
      const signature = hex(64);

      const first = await appendSettlement(brunoClient, groupId, {
        settlementId,
        operationId,
        fromId: bruno.id,
        toUserId: alice.id,
        moneyCt,
        signature,
      });
      expect(first.eventId).not.toBeNull();
      await withPg(async (db) => {
        await db.query(
          "update public.groups set ledger_version = ledger_version + 1, rotation_required_at = now() where id = $1",
          [groupId],
        );
      });
      await rpcOk(aliceClient, "block_user", { p_user_id: bruno.id });

      const replay = await appendSettlement(brunoClient, groupId, {
        settlementId: randomUUID(),
        operationId,
        fromId: bruno.id,
        toUserId: alice.id,
      }).finally(() => rpcOk(aliceClient, "unblock_user", { p_user_id: bruno.id }));
      expect(replay.eventId).toBeNull();
      expect(replay.settlementId).toBe(settlementId);
      expect(replay.ledgerVersion).toBe(first.ledgerVersion);
      const otherGroup = await createAcceptedGroupBySql(alice, [bruno]);
      const wrongGroup = settlementArgs(otherGroup, { operationId, fromId: bruno.id, toUserId: alice.id });
      await expect(rpcErrorCode(brunoClient, "append_settlement", wrongGroup)).resolves.toBe("invalid_argument");

      await expect(
        rpcErrorCode(
          aliceClient,
          "append_settlement",
          settlementArgs(groupId, {
            settlementId,
            operationId,
            fromId: bruno.id,
            toUserId: alice.id,
            moneyCt,
            signature,
          }),
        ),
      ).resolves.toBe("invalid_argument");

      await expect(
        rpcErrorCode(
          brunoClient,
          "append_settlement",
          settlementArgs(groupId, {
            settlementId,
            operationId,
            fromId: bruno.id,
            toUserId: carla.id,
            moneyCt,
            signature,
          }),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("refuses replaying an operation whose settlement was voided", async () => {
      const { groupId } = await setupSettlementGroup();
      const operationId = randomUUID();
      const settlementId = randomUUID();
      const moneyCt = hex(32);
      const signature = hex(64);
      const call = () =>
        settlementArgs(groupId, {
          settlementId,
          operationId,
          fromId: bruno.id,
          toUserId: alice.id,
          moneyCt,
          signature,
        });

      await rpcOk<SettlementResult>(brunoClient, "append_settlement", call());
      await rpcOk<VoidResult>(aliceClient, "append_settlement_void", voidArgs(settlementId));

      await expect(rpcErrorCode(brunoClient, "append_settlement", call())).resolves.toBe("settlement_voided");
    });

    it("acks a settlement retry after an epoch rotation", async () => {
      const { groupId } = await setupSettlementGroup();
      const operationId = randomUUID();
      const settlementId = randomUUID();
      const moneyCt = hex(32);
      const signature = hex(64);
      const call = () =>
        settlementArgs(groupId, {
          settlementId,
          operationId,
          fromId: bruno.id,
          toUserId: alice.id,
          moneyCt,
          signature,
        });

      const first = await rpcOk<SettlementResult>(brunoClient, "append_settlement", call());
      expect(first.eventId).not.toBeNull();

      await requireGroupRotation(groupId);
      await rpcOk(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: [alice, bruno, carla].map((member) => ({
          epoch: 2,
          recipientId: member.id,
          recipientGeneration: 1,
          sealed: hex(48),
        })),
        p_commitment: hex(32),
        p_signature: hex(64),
        p_creator_generation: 1,
      });

      const retry = await rpcOk<SettlementResult>(brunoClient, "append_settlement", call());
      expect(retry.eventId).toBeNull();
      expect(retry.settlementId).toBe(settlementId);

      const rows = await queryRows<{ count: string }>(
        "select count(*)::text as count from public.ledger_settlements where operation_id = $1",
        [operationId],
      );
      expect(rows[0].count).toBe("1");
    });
  });

  describe("append_settlement on one exact ledger", () => {
    async function billedGroup() {
      const groupId = await createAcceptedGroupBySql(alice, [bruno, carla]);
      const bill = await appendVersion(aliceClient, groupId, { participants: sortedIds([alice.id, bruno.id]) });
      return { groupId, lastSeq: bill.ledgerVersion };
    }

    const payingAt = (groupId: string, lastSeq: number | null) => ({
      ...settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id }),
      p_expected_last_seq: lastSeq,
    });

    async function paymentsIn(groupId: string): Promise<number> {
      const rows = await queryRows("select id from public.ledger_settlements where group_id = $1", [groupId]);
      return rows.length;
    }

    it("stores on the ledger the device saw, and answers a repeat the same after other facts landed", async () => {
      const { groupId, lastSeq } = await billedGroup();
      const args = payingAt(groupId, lastSeq);

      const first = await rpcOk<SettlementResult>(brunoClient, "append_settlement", args);
      const again = await rpcOk<SettlementResult>(brunoClient, "append_settlement", args);

      expect(first.ledgerVersion).toBe(lastSeq + 1);
      expect(again).toEqual({ settlementId: first.settlementId, ledgerVersion: lastSeq + 1, eventId: null });
      expect(await paymentsIn(groupId)).toBe(1);
    });

    it("refuses once any other fact landed, and stores nothing", async () => {
      const { groupId, lastSeq } = await billedGroup();
      const args = payingAt(groupId, lastSeq);
      await appendSettlement(brunoClient, groupId, { fromId: bruno.id, toUserId: alice.id });

      await expect(rpcErrorCode(brunoClient, "append_settlement", args)).resolves.toBe("stale_version");
      expect(await paymentsIn(groupId)).toBe(1);
    });

    it("refuses once another payment was undone, and stores nothing", async () => {
      const { groupId } = await billedGroup();
      const paid = await appendSettlement(brunoClient, groupId, { fromId: bruno.id, toUserId: alice.id });
      await rpcOk<VoidResult>(aliceClient, "append_settlement_void", voidArgs(paid.settlementId));

      await expect(rpcErrorCode(brunoClient, "append_settlement", payingAt(groupId, paid.ledgerVersion))).resolves.toBe(
        "stale_version",
      );
      expect(await paymentsIn(groupId)).toBe(1);
    });

    it("refuses once a member joined, and stores nothing", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno], invited: [carla] });
      const bill = await appendVersion(aliceClient, groupId, { participants: sortedIds([alice.id, bruno.id]) });
      await acceptInvitation(carla, groupId);

      await expect(rpcErrorCode(brunoClient, "append_settlement", payingAt(groupId, bill.ledgerVersion))).resolves.toBe(
        "stale_version",
      );
      expect(await paymentsIn(groupId)).toBe(0);
    });

    it("stores only one of two payments sent at once from the same ledger", async () => {
      const { groupId, lastSeq } = await billedGroup();

      const { result, contention } = await raceOnGroupLock(
        process.env.SUPABASE_DB_URL ?? "",
        { groupId, queryContains: ["append_settlement"], expectedLockWaiters: 2 },
        () =>
          Promise.all([
            brunoClient.rpc("append_settlement", payingAt(groupId, lastSeq)),
            brunoClient.rpc("append_settlement", payingAt(groupId, lastSeq)),
          ]),
      );

      expect(contention.observed).toBe(true);
      expect(result.map(({ error }) => error?.message ?? "stored").sort()).toEqual(["stale_version", "stored"]);
      expect(await paymentsIn(groupId)).toBe(1);
    });

    it("refuses a missing number, an outsider and a visitor", async () => {
      const { groupId, lastSeq } = await billedGroup();

      await expect(rpcErrorCode(brunoClient, "append_settlement", payingAt(groupId, null))).resolves.toBe(
        "invalid_argument",
      );
      await expect(rpcErrorCode(authenticateAs(dora), "append_settlement", payingAt(groupId, lastSeq))).resolves.toBe(
        "not_a_member",
      );
      const anonymous = await anonymousVisitor().rpc("append_settlement", payingAt(groupId, lastSeq));
      expect(anonymous.error?.message).toMatch(/permission denied/i);
      expect(await paymentsIn(groupId)).toBe(0);
    });

    it("takes the whole bill link or none of it", async () => {
      const { groupId, lastSeq } = await billedGroup();
      const link = { p_bill_ct: hex(86), p_bill_signature: hex(64) };
      for (const half of [{ p_bill_ct: link.p_bill_ct }, { p_bill_signature: link.p_bill_signature }]) {
        await expect(
          rpcErrorCode(brunoClient, "append_settlement", { ...payingAt(groupId, lastSeq), ...half }),
        ).resolves.toBe("invalid_argument");
      }

      const stored = await rpcOk<SettlementResult>(brunoClient, "append_settlement", {
        ...payingAt(groupId, lastSeq),
        ...link,
      });

      const rows = await queryRows(
        "select bill_ct is not null as linked from public.ledger_settlements where id = $1",
        [stored.settlementId],
      );
      expect(rows).toEqual([{ linked: true }]);
    });
  });
});

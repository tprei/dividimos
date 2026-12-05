import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createExpense,
  createGroupWithMembers,
  createTestUsers,
  equalSplitPayload,
  getBalances,
  type TestUser,
} from "@/test/integration-helpers";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

interface SettlementAck {
  settlementId: string;
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

describe.skipIf(!isIntegrationTestReady)(
  "settlement RPCs — record / void lifecycle",
  () => {
    // A paid 6000 split equally with B, so B owes A 3000. C is a member of
    // the group but not a party to the settlements; outsider never joins.
    let a: TestUser;
    let b: TestUser;
    let c: TestUser;
    let clientB: SupabaseClient;
    let groupId: string;
    let debtorOperationId: string;

    beforeAll(async () => {
      [a, b, c] = await createTestUsers(4);
      clientB = authenticateAs(b);
      groupId = await createGroupWithMembers(a, [b, c], "Liquidacoes");
      await createExpense(a, {
        groupId,
        title: "Jantar",
        totalCents: 6000,
        payload: equalSplitPayload([a.id, b.id], 6000),
      });
    });

    function owed(expected: number) {
      return [
        { kind: "user", participant_id: a.id, net_cents: expected },
        { kind: "user", participant_id: b.id, net_cents: -expected },
      ].sort((x, y) => x.participant_id.localeCompare(y.participant_id));
    }

    async function readBalances() {
      const rows = await getBalances(groupId);
      return rows.sort((x, y) => x.participant_id.localeCompare(y.participant_id));
    }

    function recordArgs(
      operationId: string,
      fromUserId: string,
      toUserId: string,
      amountCents: number,
    ) {
      return {
        p_operation_id: operationId,
        p_group_id: groupId,
        p_from_user_id: fromUserId,
        p_to_user_id: toUserId,
        p_amount_cents: amountCents,
      };
    }

    it("applies the debtor's payment to the balances in the same call", async () => {
      debtorOperationId = crypto.randomUUID();
      const ack = await rpcOk<SettlementAck>(
        clientB,
        "record_settlement",
        recordArgs(debtorOperationId, b.id, a.id, 1000),
      );
      expect(Object.keys(ack).sort()).toEqual([
        "eventId",
        "groupId",
        "ledgerVersion",
        "settlementId",
      ]);
      expect(ack.eventId).toEqual(expect.any(Number));
      expect(ack.groupId).toBe(groupId);
      expect(await readBalances()).toEqual(owed(2000));
    });

  },
);

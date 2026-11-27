import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import { settlementsOf } from "@/lib/ledger/facts/projection";
import type { LedgerFact } from "@/lib/ledger/model";
import { FOLD_VERSION } from "@/lib/sync/ledger-cache";
import { projectGroup } from "@/lib/sync/ledger-projection";
import { decodeLedgerSettlementGroup } from "@/lib/sync/ledger-wire";
import { isIntegrationTestReady, untrackTestGroup } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroup,
  createGroupWithMembers,
  createTestUsers,
  equalSplitPayload,
  expectRpcError,
  getBalances,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense, payment, paymentFact } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

interface SettlementAck {
  settlementId: string;
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

interface Settlement {
  id: string;
  operationId: string;
  groupId: string;
  fromUserId: string;
  toUserId: string;
  amountCents: number;
  status: string;
  createdBy: string;
  createdAt: string;
  confirmedAt: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
}

const SETTLEMENT_KEYS = [
  "amountCents",
  "confirmedAt",
  "createdAt",
  "createdBy",
  "fromUserId",
  "groupId",
  "id",
  "operationId",
  "status",
  "toUserId",
  "voidedAt",
  "voidedBy",
];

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

async function rpcErrorCode(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

describe.skipIf(!isIntegrationTestReady)(
  "settlement RPCs — record / void lifecycle",
  () => {
    // A paid 6000 split equally with B, so B owes A 3000. C is a member of
    // the group but not a party to the settlements; outsider never joins.
    let a: TestUser;
    let b: TestUser;
    let c: TestUser;
    let outsider: TestUser;
    let clientA: SupabaseClient;
    let clientB: SupabaseClient;
    let clientC: SupabaseClient;
    let clientOutsider: SupabaseClient;
    let groupId: string;
    let debtorOperationId: string;
    let debtorPaymentId: string;
    let creditorRecordedId: string;

    beforeAll(async () => {
      [a, b, c, outsider] = await createTestUsers(4);
      clientA = authenticateAs(a);
      clientB = authenticateAs(b);
      clientC = authenticateAs(c);
      clientOutsider = authenticateAs(outsider);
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

    async function activeSettlements(): Promise<Settlement[]> {
      const snapshot = await rpcOk<{ settlements: Settlement[] }>(
        clientB,
        "get_group",
        { p_group_id: groupId },
      );
      return snapshot.settlements;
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
      debtorPaymentId = ack.settlementId;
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

    it("lists the recorded settlement in get_group as confirmed", async () => {
      const settlements = await activeSettlements();
      expect(settlements).toHaveLength(1);
      const settlement = settlements[0];
      expect(Object.keys(settlement).sort()).toEqual(SETTLEMENT_KEYS);
      expect(settlement).toMatchObject({
        id: debtorPaymentId,
        groupId,
        fromUserId: b.id,
        toUserId: a.id,
        amountCents: 1000,
        status: "confirmed",
        createdBy: b.id,
        voidedAt: null,
        voidedBy: null,
      });
      expect(settlement.confirmedAt).toEqual(expect.any(String));
    });

    it("applies a creditor-recorded payment identically", async () => {
      const ack = await rpcOk<SettlementAck>(
        clientA,
        "record_settlement",
        recordArgs(crypto.randomUUID(), b.id, a.id, 500),
      );
      creditorRecordedId = ack.settlementId;
      expect(ack.eventId).toEqual(expect.any(Number));
      expect(await readBalances()).toEqual(owed(1500));
    });

    it("replaying the same operation id returns the same settlement without reapplying", async () => {
      const ack = await rpcOk<SettlementAck>(
        clientA,
        "record_settlement",
        recordArgs(debtorOperationId, b.id, a.id, 1000),
      );
      expect(ack.settlementId).toBe(debtorPaymentId);
      expect(ack.eventId).toBeNull();
      expect(await readBalances()).toEqual(owed(1500));
      expect(await activeSettlements()).toHaveLength(2);
      const { rows } = await withPg((client) =>
        client.query<{ count: number }>(
          "select count(*)::int as count from public.group_events " +
            "where settlement_id = $1 and kind = 'settlement_recorded'",
          [debtorPaymentId],
        ),
      );
      expect(rows[0].count).toBe(1);
    });

    it("rejects a replayed operation id with different fields and invalid_argument", async () => {
      await expect(
        rpcErrorCode(
          clientB,
          "record_settlement",
          recordArgs(debtorOperationId, a.id, b.id, 1000),
        ),
      ).resolves.toBe("invalid_argument");
      await expect(
        rpcErrorCode(
          clientB,
          "record_settlement",
          recordArgs(debtorOperationId, b.id, a.id, 999),
        ),
      ).resolves.toBe("invalid_argument");
      await expect(
        rpcErrorCode(
          clientB,
          "record_settlement",
          recordArgs(debtorOperationId, b.id, c.id, 1000),
        ),
      ).resolves.toBe("invalid_argument");
      expect(await readBalances()).toEqual(owed(1500));
      expect(await activeSettlements()).toHaveLength(2);
    });

    it("rejects paying yourself with invalid_argument", async () => {
      await expect(
        rpcErrorCode(
          clientB,
          "record_settlement",
          recordArgs(crypto.randomUUID(), b.id, b.id, 1000),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("rejects a third party recording between two members with not_party", async () => {
      await expect(
        rpcErrorCode(
          clientOutsider,
          "record_settlement",
          recordArgs(crypto.randomUUID(), b.id, a.id, 100),
        ),
      ).resolves.toBe("not_party");
      await expect(
        rpcErrorCode(
          clientC,
          "record_settlement",
          recordArgs(crypto.randomUUID(), b.id, a.id, 100),
        ),
      ).resolves.toBe("not_party");
    });

    it("rejects a non-member counterparty with counterparty_not_member", async () => {
      await expect(
        rpcErrorCode(
          clientB,
          "record_settlement",
          recordArgs(crypto.randomUUID(), b.id, outsider.id, 100),
        ),
      ).resolves.toBe("counterparty_not_member");
      await expect(
        rpcErrorCode(
          clientA,
          "record_settlement",
          recordArgs(crypto.randomUUID(), outsider.id, a.id, 100),
        ),
      ).resolves.toBe("counterparty_not_member");
    });

    it("rejects amount 0 with invalid_argument", async () => {
      await expect(
        rpcErrorCode(
          clientB,
          "record_settlement",
          recordArgs(crypto.randomUUID(), b.id, a.id, 0),
        ),
      ).resolves.toBe("invalid_argument");
    });

    it("lets the creditor void and restore the balances exactly", async () => {
      const ack = await rpcOk<SettlementAck>(clientA, "void_settlement", {
        p_settlement_id: creditorRecordedId,
      });
      expect(ack.eventId).toEqual(expect.any(Number));
      expect(await readBalances()).toEqual(owed(2000));
    });

    it("rejects a second void with settlement_voided", async () => {
      await expect(
        rpcErrorCode(clientA, "void_settlement", {
          p_settlement_id: creditorRecordedId,
        }),
      ).resolves.toBe("settlement_voided");
    });

    it("lets the debtor void their own payment and restore the original debt", async () => {
      const ack = await rpcOk<SettlementAck>(clientB, "void_settlement", {
        p_settlement_id: debtorPaymentId,
      });
      expect(ack.eventId).toEqual(expect.any(Number));
      expect(await readBalances()).toEqual(owed(3000));
      expect(await activeSettlements()).toEqual([]);
    });

    it("journals one recorded event per record with the counterparty as subject", async () => {
      const { rows } = await withPg((client) =>
        client.query<{
          kind: string;
          settlement_id: string | null;
          actor_id: string | null;
          subject_user_id: string | null;
          payload: Record<string, unknown>;
        }>(
          "select kind, settlement_id, actor_id, subject_user_id, payload " +
            "from public.group_events where group_id = $1 " +
            "and kind in ('settlement_recorded','settlement_voided') " +
            "order by id",
          [groupId],
        ),
      );
      expect(rows.map((row) => row.kind)).toEqual([
        "settlement_recorded",
        "settlement_recorded",
        "settlement_voided",
        "settlement_voided",
      ]);
      expect(rows.map((row) => row.settlement_id)).toEqual([
        debtorPaymentId,
        creditorRecordedId,
        creditorRecordedId,
        debtorPaymentId,
      ]);
      expect(rows.map((row) => [row.actor_id, row.subject_user_id])).toEqual([
        [b.id, a.id],
        [a.id, b.id],
        [a.id, b.id],
        [b.id, a.id],
      ]);
      for (const row of rows) {
        expect(Object.keys(row.payload).sort()).toEqual([
          "amountCents",
          "fromUserId",
          "toUserId",
        ]);
      }

      const { rows: kinds } = await withPg((client) =>
        client.query<{ kind: string }>(
          "select unnest(enum_range(null::public.event_kind))::text as kind",
        ),
      );
      expect(kinds.map((row) => row.kind)).not.toContain("settlement_confirmed");
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "settlement RPCs — debt bound and membership guards",
  () => {
    // Creditor paid a 6000 expense split with the debtor, so the debtor owes
    // 3000. The bystander is a member with no debt either way.
    let debtor: TestUser;
    let creditor: TestUser;
    let bystander: TestUser;
    let clientDebtor: SupabaseClient;
    let clientCreditor: SupabaseClient;
    let clientBystander: SupabaseClient;
    let groupId: string;
    let partialOperationId: string;
    let partialPaymentId: string;
    let finalPaymentId: string;

    beforeAll(async () => {
      [debtor, creditor, bystander] = await createTestUsers(3);
      clientDebtor = authenticateAs(debtor);
      clientCreditor = authenticateAs(creditor);
      clientBystander = authenticateAs(bystander);
      groupId = await createGroupWithMembers(creditor, [debtor, bystander], "Limites");
      await createExpense(creditor, {
        groupId,
        title: "Churrasco",
        totalCents: 6000,
        payload: equalSplitPayload([debtor.id, creditor.id], 6000, 1),
      });
    });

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

    function owed(expected: number) {
      return [
        { kind: "user", participant_id: creditor.id, net_cents: expected },
        { kind: "user", participant_id: debtor.id, net_cents: -expected },
      ].sort((x, y) => x.participant_id.localeCompare(y.participant_id));
    }

    async function readBalances() {
      const rows = await getBalances(groupId);
      return rows.sort((x, y) => x.participant_id.localeCompare(y.participant_id));
    }

    async function confirmedSettlementCount() {
      const { rows } = await withPg((client) =>
        client.query<{ count: number }>(
          "select count(*)::int as count from public.settlements " +
            "where group_id = $1 and status = 'confirmed'",
          [groupId],
        ),
      );
      return rows[0].count;
    }

    it("rejects recording more than the payer owes with amount_exceeds_debt", async () => {
      await expect(
        rpcErrorCode(
          clientDebtor,
          "record_settlement",
          recordArgs(crypto.randomUUID(), debtor.id, creditor.id, 3001),
        ),
      ).resolves.toBe("amount_exceeds_debt");
      await expect(
        rpcErrorCode(
          clientCreditor,
          "record_settlement",
          recordArgs(crypto.randomUUID(), debtor.id, creditor.id, 99999999),
        ),
      ).resolves.toBe("amount_exceeds_debt");
      expect(await readBalances()).toEqual(owed(3000));
    });

    it("rejects recording between two members with no debt, in both directions", async () => {
      await expect(
        rpcErrorCode(
          clientDebtor,
          "record_settlement",
          recordArgs(crypto.randomUUID(), debtor.id, bystander.id, 1000),
        ),
      ).resolves.toBe("amount_exceeds_debt");
      await expect(
        rpcErrorCode(
          clientBystander,
          "record_settlement",
          recordArgs(crypto.randomUUID(), bystander.id, debtor.id, 1000),
        ),
      ).resolves.toBe("amount_exceeds_debt");
      expect(await readBalances()).toEqual(owed(3000));
    });

    it("records a partial payment and leaves the remainder", async () => {
      partialOperationId = crypto.randomUUID();
      const ack = await rpcOk<SettlementAck>(
        clientDebtor,
        "record_settlement",
        recordArgs(partialOperationId, debtor.id, creditor.id, 1000),
      );
      partialPaymentId = ack.settlementId;
      expect(ack.eventId).toEqual(expect.any(Number));
      expect(await readBalances()).toEqual(owed(2000));
    });

    it("records exactly the owed amount and zeroes the balances", async () => {
      const ack = await rpcOk<SettlementAck>(
        clientDebtor,
        "record_settlement",
        recordArgs(crypto.randomUUID(), debtor.id, creditor.id, 2000),
      );
      finalPaymentId = ack.settlementId;
      expect(await readBalances()).toEqual([]);
    });

    it("rejects replaying a voided operation id with settlement_voided", async () => {
      await rpcOk<SettlementAck>(clientCreditor, "void_settlement", {
        p_settlement_id: partialPaymentId,
      });
      await expect(
        rpcErrorCode(
          clientDebtor,
          "record_settlement",
          recordArgs(partialOperationId, debtor.id, creditor.id, 1000),
        ),
      ).resolves.toBe("settlement_voided");
      expect(await readBalances()).toEqual(owed(1000));
      const { rows } = await withPg((client) =>
        client.query<{ count: number }>(
          "select count(*)::int as count from public.settlements where operation_id = $1",
          [partialOperationId],
        ),
      );
      expect(rows[0].count).toBe(1);
    });

    it("accepts a fresh payment covering the remaining debt after the void", async () => {
      const ack = await rpcOk<SettlementAck>(
        clientDebtor,
        "record_settlement",
        recordArgs(crypto.randomUUID(), debtor.id, creditor.id, 1000),
      );
      finalPaymentId = ack.settlementId;
      expect(await readBalances()).toEqual([]);
    });

    it("refuses the creditor voiding a payment after the debtor left with former_member_balance", async () => {
      await rpcOk<{ groupId: string }>(clientDebtor, "leave_group", {
        p_group_id: groupId,
      });
      await expect(
        rpcErrorCode(clientCreditor, "void_settlement", {
          p_settlement_id: finalPaymentId,
        }),
      ).resolves.toBe("former_member_balance");
      expect(await readBalances()).toEqual([]);
      expect(await confirmedSettlementCount()).toBe(2);
    });

    it("rejects a departed party at assert_member with not_a_member", async () => {
      await expect(
        rpcErrorCode(clientDebtor, "void_settlement", {
          p_settlement_id: finalPaymentId,
        }),
      ).resolves.toBe("not_a_member");
      await expect(
        rpcErrorCode(
          clientDebtor,
          "record_settlement",
          recordArgs(crypto.randomUUID(), debtor.id, creditor.id, 1000),
        ),
      ).resolves.toBe("not_a_member");
      expect(await readBalances()).toEqual([]);
    });

    it("still rejects voiding an already-voided settlement with settlement_voided after the counterparty left", async () => {
      await expect(
        rpcErrorCode(clientCreditor, "void_settlement", {
          p_settlement_id: partialPaymentId,
        }),
      ).resolves.toBe("settlement_voided");
      expect(await readBalances()).toEqual([]);
    });

    it("rejects a member who is not a party voiding with not_party", async () => {
      await expect(
        rpcErrorCode(clientBystander, "void_settlement", {
          p_settlement_id: finalPaymentId,
        }),
      ).resolves.toBe("not_party");
      expect(await readBalances()).toEqual([]);
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "settlement RPCs — group lifecycle guards",
  () => {
    let dmCreator: TestUser;
    let dmCounterparty: TestUser;
    let groupCreator: TestUser;
    let member: TestUser;
    let clientDmCreator: SupabaseClient;
    let clientGroupCreator: SupabaseClient;
    let clientMember: SupabaseClient;
    let dmGroupId: string;

    beforeAll(async () => {
      [dmCreator, dmCounterparty, groupCreator, member] = await createTestUsers(4);
      clientDmCreator = authenticateAs(dmCreator);
      clientGroupCreator = authenticateAs(groupCreator);
      clientMember = authenticateAs(member);
      dmGroupId = (
        await rpcOk<{ groupId: string }>(clientDmCreator, "get_or_create_dm", {
          p_user_id: dmCounterparty.id,
        })
      ).groupId;
    });

    it("rejects evicting the DM counterparty from a dm with cannot_leave_dm", async () => {
      await expect(
        rpcErrorCode(clientDmCreator, "remove_member", {
          p_group_id: dmGroupId,
          p_user_id: dmCounterparty.id,
        }),
      ).resolves.toBe("cannot_leave_dm");
    });

    it("refuses to delete a group that has an expense with group_has_history", async () => {
      const expenseGroupId = await createGroupWithMembers(
        groupCreator,
        [member],
        "Com historico",
      );
      await createExpense(groupCreator, {
        groupId: expenseGroupId,
        title: "Almoco",
        totalCents: 6000,
        payload: equalSplitPayload([groupCreator.id, member.id], 6000),
      });
      await expect(
        rpcErrorCode(clientGroupCreator, "delete_group", {
          p_group_id: expenseGroupId,
        }),
      ).resolves.toBe("outstanding_balance");

      await rpcOk<SettlementAck>(clientMember, "record_settlement", {
        p_operation_id: crypto.randomUUID(),
        p_group_id: expenseGroupId,
        p_from_user_id: member.id,
        p_to_user_id: groupCreator.id,
        p_amount_cents: 3000,
      });
      await expect(
        rpcErrorCode(clientGroupCreator, "delete_group", {
          p_group_id: expenseGroupId,
        }),
      ).resolves.toBe("group_has_history");
    });

    it("refuses to delete a group that has only a settlement with group_has_history", async () => {
      const settledGroupId = await createGroupWithMembers(
        groupCreator,
        [member],
        "So pagamento",
      );
      await createExpense(groupCreator, {
        groupId: settledGroupId,
        title: "Jantar",
        totalCents: 6000,
        payload: equalSplitPayload([groupCreator.id, member.id], 6000),
      });
      await rpcOk<SettlementAck>(clientMember, "record_settlement", {
        p_operation_id: crypto.randomUUID(),
        p_group_id: settledGroupId,
        p_from_user_id: member.id,
        p_to_user_id: groupCreator.id,
        p_amount_cents: 3000,
      });
      await withPg((client) =>
        client.query("delete from public.expenses where group_id = $1", [
          settledGroupId,
        ]),
      );
      // Writing around delete_expense leaves the projection stale on purpose,
      // so the invariant sweep would otherwise fail on this fixture.
      untrackTestGroup(settledGroupId);
      await expect(
        rpcErrorCode(clientGroupCreator, "delete_group", {
          p_group_id: settledGroupId,
        }),
      ).resolves.toBe("group_has_history");
    });

    it("deletes a group that never held money", async () => {
      const emptyGroupId = await createGroupWithMembers(
        groupCreator,
        [member],
        "Vazio",
      );
      const ack = await rpcOk<{ groupId: string }>(
        clientGroupCreator,
        "delete_group",
        { p_group_id: emptyGroupId },
      );
      expect(ack.groupId).toBe(emptyGroupId);
      const { rows } = await withPg((client) =>
        client.query<{ count: number }>(
          "select count(*)::int as count from public.groups where id = $1",
          [emptyGroupId],
        ),
      );
      expect(rows[0].count).toBe(0);
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "settlement RPCs — overpay override (p_allow_overpay)",
  () => {
    let debtor: TestUser;
    let creditor: TestUser;
    let clientDebtor: SupabaseClient;
    let clientCreditor: SupabaseClient;
    let debtGroupId: string;
    let zeroGroupId: string;
    beforeAll(async () => {
      [debtor, creditor] = await createTestUsers(2);
      clientDebtor = authenticateAs(debtor);
      clientCreditor = authenticateAs(creditor);

      debtGroupId = await createGroupWithMembers(creditor, [debtor], "Overpay");
      await createExpense(creditor, {
        groupId: debtGroupId,
        title: "Almoço",
        totalCents: 6000,
        payload: equalSplitPayload([debtor.id, creditor.id], 6000, 1),
      });

      zeroGroupId = await createGroupWithMembers(creditor, [debtor], "Zerado");
    });

    async function readBalances(groupId: string) {
      const rows = await getBalances(groupId);
      return rows.sort((x, y) => x.participant_id.localeCompare(y.participant_id));
    }

    it("accepts an overpayment and crosses balances past zero", async () => {
      const ack = await rpcOk<SettlementAck>(clientDebtor, "record_settlement", {
        p_operation_id: crypto.randomUUID(),
        p_group_id: debtGroupId,
        p_from_user_id: debtor.id,
        p_to_user_id: creditor.id,
        p_amount_cents: 4000,
        p_allow_overpay: true,
      });
      expect(ack.settlementId).toBeTruthy();

      const balances = await readBalances(debtGroupId);
      const sorted = [
        { kind: "user", participant_id: creditor.id, net_cents: -1000 },
        { kind: "user", participant_id: debtor.id, net_cents: 1000 },
      ].sort((x, y) => x.participant_id.localeCompare(y.participant_id));
      expect(balances).toEqual(sorted);
    });

    it("rejects a zero-balance settlement by default and accepts it with override", async () => {
      await expect(
        rpcErrorCode(clientDebtor, "record_settlement", {
          p_operation_id: crypto.randomUUID(),
          p_group_id: zeroGroupId,
          p_from_user_id: debtor.id,
          p_to_user_id: creditor.id,
          p_amount_cents: 1000,
        }),
      ).resolves.toBe("amount_exceeds_debt");

      const ack = await rpcOk<SettlementAck>(clientDebtor, "record_settlement", {
        p_operation_id: crypto.randomUUID(),
        p_group_id: zeroGroupId,
        p_from_user_id: debtor.id,
        p_to_user_id: creditor.id,
        p_amount_cents: 1000,
        p_allow_overpay: true,
      });
      expect(ack.settlementId).toBeTruthy();
    });

    it("still rejects a zero amount even with override", async () => {
      await expect(
        rpcErrorCode(clientDebtor, "record_settlement", {
          p_operation_id: crypto.randomUUID(),
          p_group_id: debtGroupId,
          p_from_user_id: debtor.id,
          p_to_user_id: creditor.id,
          p_amount_cents: 0,
          p_allow_overpay: true,
        }),
      ).resolves.toBe("invalid_argument");
    });

    it("still rejects a non-member actor even with override", async () => {
      // leave_group refuses while a balance is outstanding. The overpay
      // crossed the pair past zero, so settle the credit back down to zero
      // first — itself only possible with the override, since the receiver
      // now holds a positive net.
      await rpcOk<SettlementAck>(clientCreditor, "record_settlement", {
        p_operation_id: crypto.randomUUID(),
        p_group_id: debtGroupId,
        p_from_user_id: creditor.id,
        p_to_user_id: debtor.id,
        p_amount_cents: 1000,
        p_allow_overpay: true,
      });

      await rpcOk<{ groupId: string }>(clientDebtor, "leave_group", {
        p_group_id: debtGroupId,
      });

      await expect(
        rpcErrorCode(clientDebtor, "record_settlement", {
          p_operation_id: crypto.randomUUID(),
          p_group_id: debtGroupId,
          p_from_user_id: debtor.id,
          p_to_user_id: creditor.id,
          p_amount_cents: 1000,
          p_allow_overpay: true,
        }),
      ).resolves.toBe("not_a_member");
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "settlement RPCs — membership-authorized detail reads",
  () => {
    // The creditor funds a 6000 expense split equally with the debtor, who
    // then pays 1000 back. The third member is accepted but is no party to
    // the payment; the pending user was invited and never accepted; the
    // outsider never joined. Detail reads follow membership alone, not
    // payer or recipient identity.
    let creditor: TestUser;
    let debtor: TestUser;
    let thirdMember: TestUser;
    let pending: TestUser;
    let outsider: TestUser;
    let clientDebtor: SupabaseClient;
    let clientThirdMember: SupabaseClient;
    let clientPending: SupabaseClient;
    let clientOutsider: SupabaseClient;
    let groupId: string;
    let paymentId: string;

    beforeAll(async () => {
      [creditor, debtor, thirdMember, pending, outsider] = await createTestUsers(5);
      clientDebtor = authenticateAs(debtor);
      clientThirdMember = authenticateAs(thirdMember);
      clientPending = authenticateAs(pending);
      clientOutsider = authenticateAs(outsider);
      // Inviting through group creation leaves this user unaccepted.
      groupId = (
        await createGroup(creditor, "Detalhes", [
          debtor.id,
          thirdMember.id,
          pending.id,
        ])
      ).groupId;
      await acceptInvitation(debtor, groupId);
      await acceptInvitation(thirdMember, groupId);
      await createExpense(creditor, {
        groupId,
        title: "Jantar",
        totalCents: 6000,
        payload: equalSplitPayload([creditor.id, debtor.id], 6000),
      });
      const ack = await rpcOk<SettlementAck>(clientDebtor, "record_settlement", {
        p_operation_id: crypto.randomUUID(),
        p_group_id: groupId,
        p_from_user_id: debtor.id,
        p_to_user_id: creditor.id,
        p_amount_cents: 1000,
      });
      paymentId = ack.settlementId;
    });

    async function recentConfirmedIds(): Promise<string[]> {
      const snapshot = await rpcOk<{ settlements: Settlement[] }>(
        clientThirdMember,
        "get_group",
        { p_group_id: groupId },
      );
      return snapshot.settlements.map((settlement) => settlement.id);
    }

    it("returns the confirmed settlement to an accepted member who is not a party", async () => {
      const wrapper = await rpcOk<{ settlement: Settlement }>(
        clientThirdMember,
        "get_settlement",
        { p_settlement_id: paymentId },
      );
      expect(Object.keys(wrapper).sort()).toEqual(["settlement"]);
      expect(Object.keys(wrapper.settlement).sort()).toEqual(SETTLEMENT_KEYS);
      expect(wrapper.settlement).toMatchObject({
        id: paymentId,
        groupId,
        fromUserId: debtor.id,
        toUserId: creditor.id,
        amountCents: 1000,
        status: "confirmed",
        createdBy: debtor.id,
        voidedAt: null,
        voidedBy: null,
      });
      expect(wrapper.settlement.confirmedAt).toEqual(expect.any(String));
    });

    it("still returns a settlement once it falls out of the recent confirmed bound", async () => {
      // Fifty newer one-cent payments push the fixture's first payment past
      // the snapshot's fifty-most-recent confirmed list; the detail read
      // still reaches the full history. Overpay is the fixture lever to
      // keep recording payments after the pair crosses zero.
      for (let i = 0; i < 50; i += 1) {
        await rpcOk<SettlementAck>(clientDebtor, "record_settlement", {
          p_operation_id: crypto.randomUUID(),
          p_group_id: groupId,
          p_from_user_id: debtor.id,
          p_to_user_id: creditor.id,
          p_amount_cents: 1,
          p_allow_overpay: true,
        });
      }
      const recentIds = await recentConfirmedIds();
      expect(recentIds).toHaveLength(50);
      expect(recentIds).not.toContain(paymentId);
      const wrapper = await rpcOk<{ settlement: Settlement }>(
        clientThirdMember,
        "get_settlement",
        { p_settlement_id: paymentId },
      );
      expect(wrapper.settlement).toMatchObject({
        id: paymentId,
        status: "confirmed",
      });
    });

    it("returns the voided settlement with its authoritative status", async () => {
      await rpcOk<SettlementAck>(clientDebtor, "void_settlement", {
        p_settlement_id: paymentId,
      });
      // Voided rows leave the confirmed list entirely but stay readable.
      expect(await recentConfirmedIds()).not.toContain(paymentId);
      const wrapper = await rpcOk<{ settlement: Settlement }>(
        clientThirdMember,
        "get_settlement",
        { p_settlement_id: paymentId },
      );
      expect(Object.keys(wrapper).sort()).toEqual(["settlement"]);
      expect(wrapper.settlement).toMatchObject({
        id: paymentId,
        groupId,
        fromUserId: debtor.id,
        toUserId: creditor.id,
        amountCents: 1000,
        status: "voided",
        voidedBy: debtor.id,
      });
      expect(wrapper.settlement.voidedAt).toEqual(expect.any(String));
    });

    it("raises settlement_not_found for a missing id", async () => {
      await expect(
        rpcErrorCode(clientThirdMember, "get_settlement", {
          p_settlement_id: crypto.randomUUID(),
        }),
      ).resolves.toBe("settlement_not_found");
    });

    it("denies a pending invitee with not_a_member", async () => {
      await expect(
        rpcErrorCode(clientPending, "get_settlement", {
          p_settlement_id: paymentId,
        }),
      ).resolves.toBe("not_a_member");
    });

    it("denies an outside user with not_a_member", async () => {
      await expect(
        rpcErrorCode(clientOutsider, "get_settlement", {
          p_settlement_id: paymentId,
        }),
      ).resolves.toBe("not_a_member");
    });
  },
);

describe.skipIf(!isIntegrationTestReady)("encrypted settlements: parties, replays, and voids", () => {
  it("records a payment once, acknowledges replays without appending, and voids it once", async () => {
    const [ana, bruno, carla, outsider] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);
    await expectActorsAgree(actors, groupId, [expenseFact(lunch)]);

    const pay = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    const { ledgerVersion } = await debtor.recordSettlement(pay);
    const settled = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(pay)]);
    expect(settled.settlements).toEqual([
      { id: pay.settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800, voided: false },
    ]);

    await expect(debtor.recordSettlement(pay)).resolves.toMatchObject({ ledgerVersion });
    await expect((await debtor.prepareSettlement({ ...pay, amountCents: 999 })).send()).resolves.toMatchObject({ ledgerVersion });
    await expect((await debtor.prepareSettlement({ ...pay, toUserId: carla.id })).send()).rejects.toMatchObject({ code: "invalid_argument" });
    await expect((await bystander.prepareSettlement(pay)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    expect((await owner.sync(groupId)).lastSeq).toBe(ledgerVersion);
    await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(pay)]);

    const self = payment({ groupId, fromId: bruno.id, toUserId: bruno.id, amountCents: 800 });
    await expect(debtor.recordSettlement(self)).rejects.toMatchObject({ code: "invalid_payload" });
    await expect((await debtor.prepareSettlement(self)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    const byBystander = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    await expect(bystander.recordSettlement(byBystander)).rejects.toMatchObject({ code: "not_party" });
    await expect((await bystander.prepareSettlement(byBystander)).send()).rejects.toMatchObject({ code: "not_party" });
    const toOutsider = payment({ groupId, fromId: bruno.id, toUserId: outsider.id, amountCents: 800 });
    await expect(debtor.recordSettlement(toOutsider)).rejects.toMatchObject({ code: "counterparty_not_member" });
    await expect((await debtor.prepareSettlement(toOutsider)).send()).rejects.toMatchObject({ code: "counterparty_not_member" });
    expect((await owner.sync(groupId)).lastSeq).toBe(ledgerVersion);

    const voidOf = { groupId, settlementId: pay.settlementId };
    const unknown = { groupId, settlementId: crypto.randomUUID() };
    await expect(owner.voidSettlement(unknown)).rejects.toMatchObject({ code: "settlement_not_found" });
    await expect((await owner.prepareVoid(unknown)).send()).rejects.toMatchObject({ code: "settlement_not_found" });
    await expect(bystander.voidSettlement(voidOf)).rejects.toMatchObject({ code: "not_party" });
    await expect((await bystander.prepareVoid(voidOf)).send()).rejects.toMatchObject({ code: "not_party" });
    expect((await owner.sync(groupId)).lastSeq).toBe(ledgerVersion);

    await owner.voidSettlement(voidOf);
    const voidedFacts: LedgerFact[] = [expenseFact(lunch), { ...paymentFact(pay), status: "voided" }];
    const voided = await expectActorsAgree(actors, groupId, voidedFacts);
    expect(voided.settlements).toEqual([
      { id: pay.settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800, voided: true },
    ]);
    await expect(owner.voidSettlement(voidOf)).rejects.toMatchObject({ code: "settlement_voided" });
    await expect((await owner.prepareVoid(voidOf)).send()).rejects.toMatchObject({ code: "settlement_voided" });
    await expect(debtor.recordSettlement(pay)).rejects.toMatchObject({ code: "settlement_voided" });
    await expectActorsAgree(actors, groupId, voidedFacts);
  });

  it("denies an overpay before send, folds a stored overpay as invalid, and refuses to void it", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);
    const base: LedgerFact[] = [expenseFact(lunch)];
    await expectActorsAgree(actors, groupId, base);

    const before = (await owner.sync(groupId)).lastSeq;
    const over = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 801 });
    await expect(debtor.recordSettlement(over)).rejects.toMatchObject({ code: "amount_exceeds_debt" });
    const reverse = payment({ groupId, fromId: ana.id, toUserId: bruno.id, amountCents: 100 });
    await expect(owner.recordSettlement(reverse)).rejects.toMatchObject({ code: "amount_exceeds_debt" });
    expect((await owner.sync(groupId)).lastSeq).toBe(before);

    await (await debtor.prepareSettlement(over)).send();
    await (await owner.prepareSettlement(reverse)).send();
    const stored = await owner.sync(groupId);
    expect(stored.settlements.get(over.settlementId)).toMatchObject({ valid: false, reason: "settlement_overpay", amountCents: 801, voided: false });
    expect(stored.settlements.get(reverse.settlementId)).toMatchObject({ valid: false, reason: "settlement_overpay", amountCents: 100, voided: false });
    expect((await expectActorsAgree(actors, groupId, base)).settlements).toEqual([]);

    const overVoid = { groupId, settlementId: over.settlementId };
    await expect(owner.voidSettlement(overVoid)).rejects.toMatchObject({ code: "settlement_not_found" });
    const verdict = await (await owner.prepareVoid(overVoid)).send();
    expect((await owner.sync(groupId)).voidVerdicts.get(verdict.ledgerVersion)).toEqual({ ok: false, reason: "settlement_unknown" });
    expect((await expectActorsAgree(actors, groupId, base)).settlements).toEqual([]);
  });

  it("folds a stored zero amount as invalid and rejects it at confirmation", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);

    const zero = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 0 });
    await expect(debtor.recordSettlement(zero)).rejects.toMatchObject({ code: "fact_rejected" });
    expect((await owner.sync(groupId)).settlements.get(zero.settlementId)).toMatchObject({ valid: false, amountCents: 0 });
    expect((await expectActorsAgree(actors, groupId, [expenseFact(lunch)])).settlements).toEqual([]);
  });

  it("moves balances to the crossing net when an override pays beyond the debt", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);

    const crossing = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 1000 });
    await debtor.recordSettlement({ ...crossing, allowOverpay: true });
    const crossed = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(crossing)]);
    expect(Object.fromEntries(crossed.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [bruno.id]: 200, [ana.id]: -200 });
  });

  it("refuses a payment at zero balance without override and accepts it with override", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);

    const settle = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    await debtor.recordSettlement(settle);
    const extra = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 500 });
    await expect(debtor.recordSettlement(extra)).rejects.toMatchObject({ code: "amount_exceeds_debt" });
    await debtor.recordSettlement({ ...extra, allowOverpay: true });
    const settledUp = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(settle), paymentFact(extra)]);
    expect(Object.fromEntries(settledUp.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [bruno.id]: 500, [ana.id]: -500 });
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted settlements: former members and the history latch", () => {
  it("freezes a departed member's net: preflight refuses the void, the fold rejects a stored void, departed writes fail", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);
    const pay = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    await debtor.recordSettlement(pay);
    const voidOf = { groupId, settlementId: pay.settlementId };

    const lateSettle = await debtor.prepareSettlement(
      payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 1 }),
    );
    const lateVoid = await debtor.prepareVoid(voidOf);
    const left = await debtor.client.rpc("leave_group", { p_group_id: groupId });
    expect(left.error).toBeNull();

    await expect(owner.voidSettlement(voidOf)).rejects.toMatchObject({ code: "former_member_balance" });
    await expect(debtor.recordSettlement(pay)).rejects.toMatchObject({ code: "not_a_member" });
    await expect(debtor.sync(groupId)).rejects.toMatchObject({ code: "not_a_member" });
    await expect(lateSettle.send()).rejects.toMatchObject({ code: "not_a_member" });
    await expect(lateVoid.send()).rejects.toMatchObject({ code: "not_a_member" });

    await owner.rotate(groupId);
    const frozen = await (await owner.prepareVoid(voidOf)).send();
    expect((await owner.sync(groupId)).voidVerdicts.get(frozen.ledgerVersion)).toEqual({ ok: false, reason: "departed_member_net_change" });
    const remaining = await expectActorsAgree([owner, bystander], groupId, [expenseFact(lunch), paymentFact(pay)]);
    expect(remaining.settlements).toEqual([
      { id: pay.settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800, voided: false },
    ]);
  });

  it("latches delete_group on any financial fact, including stored-invalid settlements", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const quiet = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const deleted = await owner.client.rpc("delete_group", { p_group_id: quiet });
    expect(deleted.error).toBeNull();
    expect(deleted.data).toEqual({ groupId: quiet });

    const withValid = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const brunoActor = await createE2eeActor(bruno);
    await brunoActor.recordSettlement({ ...payment({ groupId: withValid, fromId: bruno.id, toUserId: ana.id, amountCents: 800 }), allowOverpay: true });
    expect(await expectRpcError(owner.client.rpc("delete_group", { p_group_id: withValid }))).toBe("group_has_history");

    const withInvalid = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    await (await brunoActor.prepareSettlement(payment({ groupId: withInvalid, fromId: bruno.id, toUserId: ana.id, amountCents: 800 }))).send();
    expect(await expectRpcError(owner.client.rpc("delete_group", { p_group_id: withInvalid }))).toBe("group_has_history");

    const withExpense = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    await owner.createExpense(lunchExpense(withExpense, [ana.id, bruno.id]));
    expect(await expectRpcError(owner.client.rpc("delete_group", { p_group_id: withExpense }))).toBe("group_has_history");
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted settlements: detail reads and nonmembers", () => {
  it("keeps an older payment's detail in every member's fold past the recent bound, then voided", async () => {
    const [ana, bruno, carla, pending, outsider] = await createTestUsers(5);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla], invited: [pending] });
    const [owner, debtor, bystander] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);
    const first = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    await debtor.recordSettlement(first);
    const newer = Array.from({ length: 50 }, (_, index) => ({
      ...payment(index % 2 === 0
        ? { groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 1 }
        : { groupId, fromId: ana.id, toUserId: bruno.id, amountCents: 1 }),
      allowOverpay: true,
    }));
    // Payers alternate and skip confirm(): every confirmed write re-reads account keys, capped at 120 per minute per caller.
    for (const input of newer) await (await (input.fromId === bruno.id ? debtor : owner).prepareSettlement(input)).send();
    const row = { id: first.settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800 };

    const settled = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(first), ...newer.map(paymentFact)]);
    expect(settled.settlements).toContainEqual({ ...row, voided: false });
    const meta = actorRpcValue(
      await bystander.client.rpc("get_group_ledger_metadata", { p_group_id: groupId }), decodeGroupLedgerMetadata);
    const state = await bystander.sync(groupId);
    const ledger = { foldVersion: FOLD_VERSION, groupId, lastSeq: state.lastSeq, state, blockedAtSeq: null };
    const recent = projectGroup({ meta, ledger, contents: new Map(), viewerId: carla.id }).snapshot.settlements;
    expect(recent).toHaveLength(50);
    expect(recent.map(({ id }) => id)).not.toContain(first.settlementId);
    expect(actorRpcValue(await bystander.client.rpc("get_ledger_settlement_group", { p_settlement_id: first.settlementId }),
      decodeLedgerSettlementGroup)).toEqual({ groupId });

    await owner.voidSettlement({ groupId, settlementId: first.settlementId });
    const voidedFacts: LedgerFact[] = [expenseFact(lunch), { ...paymentFact(first), status: "voided" }, ...newer.map(paymentFact)];
    expect((await expectActorsAgree(actors, groupId, voidedFacts)).settlements).toContainEqual({ ...row, voided: true });
    expect(settlementsOf(await bystander.sync(groupId)).find(({ id }) => id === first.settlementId))
      .toMatchObject({ status: "voided", createdBy: bruno.id, voidedBy: ana.id });
    for (const user of [pending, outsider]) {
      expect(await expectRpcError(authenticateAs(user).rpc("get_ledger_settlement_group", {
        p_settlement_id: first.settlementId,
      }))).toBe("not_a_member");
    }
    expect(await expectRpcError(bystander.client.rpc("get_ledger_settlement_group", { p_settlement_id: crypto.randomUUID() })))
      .toBe("not_a_member");
  }, 60_000);

  it("serves the settled detail to a third member and refuses a nonmember's reads and writes", async () => {
    const [ana, bruno, carla, outsider] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [owner, debtor, bystander, stranger] = await Promise.all([
      createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla), createE2eeActor(outsider),
    ]);
    const actors = [owner, debtor, bystander];
    const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
    await owner.createExpense(lunch);
    const pay = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
    await debtor.recordSettlement(pay);
    const settled = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(pay)]);
    expect(settled.settlements).toEqual([
      { id: pay.settlementId, fromKind: "user", fromId: bruno.id, toUserId: ana.id, amountCents: 800, voided: false },
    ]);

    await expect(stranger.sync(groupId)).rejects.toMatchObject({ code: "not_a_member" });
    const intruder = payment({ groupId, fromId: outsider.id, toUserId: ana.id, amountCents: 800 });
    await expect(stranger.recordSettlement({ ...intruder, allowOverpay: true })).rejects.toMatchObject({ code: "not_a_member" });
    await expect(stranger.voidSettlement({ groupId, settlementId: pay.settlementId })).rejects.toMatchObject({ code: "not_a_member" });
  });
});

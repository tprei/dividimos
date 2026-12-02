import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import { settlementsOf } from "@/lib/ledger/facts/projection";
import type { LedgerFact } from "@/lib/ledger/model";
import { FOLD_VERSION } from "@/lib/sync/ledger-cache";
import { projectGroup } from "@/lib/sync/ledger-projection";
import { decodeLedgerSettlementGroup } from "@/lib/sync/ledger-wire";
import { appendSettlement } from "@/lib/sync/ledger-write";
import { isIntegrationTestReady, untrackTestGroup } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createExpense,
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
  "encrypted settlements: creditor and debtor paths",
  () => {
    it("lets the creditor record a payment, replay it, and void it to restore the debt", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
      const [owner, debtor, bystander] = await Promise.all([
        createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
      ]);
      const actors = [owner, debtor, bystander];
      const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
      await owner.createExpense(lunch);

      const pay = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 500 });
      const { ledgerVersion } = await owner.recordSettlement(pay);
      const recorded = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(pay)]);
      expect(Object.fromEntries(recorded.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [ana.id]: 300, [bruno.id]: -300 });

      await expect(owner.recordSettlement(pay)).resolves.toMatchObject({ ledgerVersion });
      expect((await owner.sync(groupId)).lastSeq).toBe(ledgerVersion);

      await owner.voidSettlement({ groupId, settlementId: pay.settlementId });
      const voided = await expectActorsAgree(actors, groupId, [expenseFact(lunch), { ...paymentFact(pay), status: "voided" }]);
      expect(Object.fromEntries(voided.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [ana.id]: 800, [bruno.id]: -800 });
    });

    it("lets the debtor void their own payment and restores the original debt", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
      const [owner, debtor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
      const actors = [owner, debtor];
      const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
      await owner.createExpense(lunch);

      const pay = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
      await debtor.recordSettlement(pay);
      const settled = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(pay)]);
      expect(settled.balances).toEqual([]);

      await debtor.voidSettlement({ groupId, settlementId: pay.settlementId });
      const voided = await expectActorsAgree(actors, groupId, [expenseFact(lunch), { ...paymentFact(pay), status: "voided" }]);
      expect(Object.fromEntries(voided.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [ana.id]: 800, [bruno.id]: -800 });
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "encrypted settlements: partial remainders, debt bound, and client refusals",
  () => {
    it("records a partial payment, reopens the remainder when it is voided, and refuses a re-void after the debtor left", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
      const [owner, debtor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
      const actors = [owner, debtor];
      const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
      await owner.createExpense(lunch);

      const partial = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 300 });
      await debtor.recordSettlement(partial);
      const partlyPaid = await expectActorsAgree(actors, groupId, [expenseFact(lunch), paymentFact(partial)]);
      expect(Object.fromEntries(partlyPaid.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [ana.id]: 500, [bruno.id]: -500 });

      await owner.voidSettlement({ groupId, settlementId: partial.settlementId });
      const reopened: LedgerFact[] = [expenseFact(lunch), { ...paymentFact(partial), status: "voided" }];
      const reopenedState = await expectActorsAgree(actors, groupId, reopened);
      expect(Object.fromEntries(reopenedState.balances.map((row) => [row.participantId, row.netCents] as const))).toEqual({ [ana.id]: 800, [bruno.id]: -800 });

      const remainder = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 800 });
      await debtor.recordSettlement(remainder);
      const cleared = await expectActorsAgree(actors, groupId, [...reopened, paymentFact(remainder)]);
      expect(cleared.balances).toEqual([]);

      const left = await debtor.client.rpc("leave_group", { p_group_id: groupId });
      expect(left.error).toBeNull();
      await expect(owner.voidSettlement({ groupId, settlementId: partial.settlementId })).rejects.toMatchObject({ code: "settlement_voided" });
    });

    it("refuses payments past the debt between members who owe nothing, and from a non-member", async () => {
      const [ana, bruno, carla, outsider] = await createTestUsers(4);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
      const [owner, debtor, bystander] = await Promise.all([
        createE2eeActor(ana), createE2eeActor(bruno), createE2eeActor(carla),
      ]);
      const actors = [owner, debtor, bystander];
      const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
      await owner.createExpense(lunch);
      const lastSeq = (await owner.sync(groupId)).lastSeq;

      const carlaPays = payment({ groupId, fromId: carla.id, toUserId: bruno.id, amountCents: 100 });
      await expect(bystander.recordSettlement(carlaPays)).rejects.toMatchObject({ code: "amount_exceeds_debt" });
      const brunoPays = payment({ groupId, fromId: bruno.id, toUserId: carla.id, amountCents: 100 });
      await expect(debtor.recordSettlement(brunoPays)).rejects.toMatchObject({ code: "amount_exceeds_debt" });
      const outsiderPays = { ...payment({ groupId, fromId: outsider.id, toUserId: ana.id, amountCents: 100 }), allowOverpay: true };
      await expect(owner.recordSettlement(outsiderPays)).rejects.toMatchObject({ code: "counterparty_not_member" });

      await expectActorsAgree(actors, groupId, [expenseFact(lunch)]);
      expect((await owner.sync(groupId)).lastSeq).toBe(lastSeq);
    });

    it("refuses a zero payment in the client before any append", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
      const owner = await createE2eeActor(ana);
      const lunch = lunchExpense(groupId, [ana.id, bruno.id]);
      await owner.createExpense(lunch);
      const lastSeq = (await owner.sync(groupId)).lastSeq;

      const zero = payment({ groupId, fromId: bruno.id, toUserId: ana.id, amountCents: 0 });
      await expect(appendSettlement(zero)).rejects.toMatchObject({ code: "invalid_argument" });
      expect((await owner.sync(groupId)).lastSeq).toBe(lastSeq);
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
      ).resolves.toBe("group_has_history");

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
    expect(settlementsOf(state).find(({ id }) => id === first.settlementId)).toEqual({
      id: first.settlementId,
      operationId: expect.any(String),
      groupId,
      fromUserId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      status: "confirmed",
      createdBy: bruno.id,
      createdAt: expect.any(String),
      confirmedAt: expect.any(String),
      voidedAt: null,
      voidedBy: null,
    });
    const ledger = { foldVersion: FOLD_VERSION, groupId, lastSeq: state.lastSeq, state, blockedAtSeq: null };
    const recent = projectGroup({ meta, ledger, contents: new Map(), viewerId: carla.id }).snapshot.settlements;
    expect(recent).toHaveLength(50);
    expect(recent.map(({ id }) => id)).not.toContain(first.settlementId);
    expect(actorRpcValue(await bystander.client.rpc("get_ledger_settlement_group", { p_settlement_id: first.settlementId }),
      decodeLedgerSettlementGroup)).toEqual({ groupId });

    await owner.voidSettlement({ groupId, settlementId: first.settlementId });
    const voidedFacts: LedgerFact[] = [expenseFact(lunch), { ...paymentFact(first), status: "voided" }, ...newer.map(paymentFact)];
    expect((await expectActorsAgree(actors, groupId, voidedFacts)).settlements).toContainEqual({ ...row, voided: true });
    const voidedState = await bystander.sync(groupId);
    expect(settlementsOf(voidedState).find(({ id }) => id === first.settlementId)).toEqual({
      id: first.settlementId,
      operationId: expect.any(String),
      groupId,
      fromUserId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      status: "voided",
      createdBy: bruno.id,
      createdAt: expect.any(String),
      confirmedAt: expect.any(String),
      voidedAt: expect.any(String),
      voidedBy: ana.id,
    });
    const voidedMeta = actorRpcValue(
      await bystander.client.rpc("get_group_ledger_metadata", { p_group_id: groupId }),
      decodeGroupLedgerMetadata,
    );
    const voidedLedger = { foldVersion: FOLD_VERSION, groupId, lastSeq: voidedState.lastSeq, state: voidedState, blockedAtSeq: null };
    const voidedRecent = projectGroup({ meta: voidedMeta, ledger: voidedLedger, contents: new Map(), viewerId: carla.id }).snapshot.settlements;
    expect(voidedRecent).toHaveLength(50);
    expect(voidedRecent.map(({ id }) => id)).not.toContain(first.settlementId);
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

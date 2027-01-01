import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { createAcceptedGroupBySql } from "@/test/e2ee-actor-fixtures";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { anonymousVisitor, authenticateAs, expectRpcError, queryRows, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
  type AppendVersionResult,
} from "@/test/rpc-ledger-facts-test-support";
import { settlementArgs, type SettlementResult } from "@/test/rpc-ledger-settlement-test-support";

type Payment = ReturnType<typeof settlementArgs>;

function correction(settlementId: string, payment: unknown) {
  return { p_settlement_id: settlementId, p_author_generation: 1, p_signature: hex(64), p_payment: payment };
}

describe.skipIf(!isIntegrationTestReady)("correcting payments", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let carla: TestUser;
  let dora: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    ({ alice, bruno, carla, dora, aliceClient, brunoClient, carlaClient } = await setupLedgerFactUsers());
  });

  const byBruno = (groupId: string) => settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id });

  /** Alice's bill with Bruno and Carla, which Bruno paid in two times. */
  async function brunoPaidTwice() {
    const groupId = await createAcceptedGroupBySql(alice, [bruno, carla]);
    const participants = sortedIds([alice.id, bruno.id, carla.id]);
    const created = versionArgs(groupId, { participants });
    const bill = await rpcOk<AppendVersionResult>(aliceClient, "append_expense_version", created);
    const first = await rpcOk<SettlementResult>(brunoClient, "append_settlement", byBruno(groupId));
    const second = await rpcOk<SettlementResult>(brunoClient, "append_settlement", byBruno(groupId));
    const kept = byBruno(groupId);
    const corrections = [correction(first.settlementId, null), correction(second.settlementId, kept)];
    const lowered = versionArgs(groupId, {
      expenseId: bill.expenseId,
      versionNo: 2,
      expected: 1,
      participants,
      prevHash: String(created.p_version_hash),
    });
    delete lowered.p_client_id;
    delete lowered.p_receipt_digest;
    return {
      groupId,
      first,
      second,
      kept,
      own: { p_group_id: groupId, p_corrections: corrections, p_expected_last_seq: second.ledgerVersion },
      withBill: { p_version: lowered, p_corrections: corrections, p_expected_last_seq: second.ledgerVersion },
    };
  }

  /** Every fact of the group in order: what it is, and whether it was undone. */
  async function stored(groupId: string) {
    const rows = await queryRows<{ id: string; undone: boolean }>(
      `select id::text, void_seq is not null as undone from public.ledger_settlements where group_id = $1
       union all
       select 'version ' || version_no, false from public.ledger_expense_versions where group_id = $1
       order by 1`,
      [groupId],
    );
    return new Map(rows.map(({ id, undone }) => [id, undone]));
  }

  it("undoes every payment and records what stays of the last one", async () => {
    const { groupId, first, second, kept, own } = await brunoPaidTwice();
    const result = await rpcOk<{ ledgerVersion: number }>(aliceClient, "correct_payments", own);
    expect(result.ledgerVersion).toBe(second.ledgerVersion + 3);
    expect(await stored(groupId)).toEqual(
      new Map([
        [first.settlementId, true],
        [second.settlementId, true],
        [kept.p_settlement_id, false],
        ["version 1", false],
      ]),
    );
    expect(await expectRpcError(aliceClient.rpc("correct_payments", own))).toBe("stale_version");
  });

  it("writes the bill after them, once however often it is sent", async () => {
    const { groupId, first, second, kept, withBill } = await brunoPaidTwice();
    const saved = await rpcOk<AppendVersionResult>(aliceClient, "append_corrected_expense_version", withBill);
    const again = await rpcOk<AppendVersionResult>(aliceClient, "append_corrected_expense_version", withBill);
    expect(saved).toMatchObject({ versionNo: 2, ledgerVersion: second.ledgerVersion + 4 });
    expect(again).toEqual({ ...saved, eventId: null });
    expect(await stored(groupId)).toEqual(
      new Map([
        [first.settlementId, true],
        [second.settlementId, true],
        [kept.p_settlement_id, false],
        ["version 1", false],
        ["version 2", false],
      ]),
    );
  });

  it("leaves every payment alone when one of them, or the bill, is refused", async () => {
    const { groupId, first, second, kept, own, withBill } = await brunoPaidTwice();
    const untouched = new Map([
      [first.settlementId, false],
      [second.settlementId, false],
      ["version 1", false],
    ]);
    const secondIs = (payment: unknown) => ({
      ...own,
      p_corrections: [own.p_corrections[0], correction(second.settlementId, payment)],
    });
    const secondAs = (payment: Partial<Payment>) => secondIs({ ...kept, ...payment });
    const [{ operation_id: usedOperation }] = await queryRows<{ operation_id: string }>(
      "select operation_id::text from public.ledger_settlements where id = $1",
      [first.settlementId],
    );
    const refusals: [object, string][] = [
      [secondAs({ p_from_id: carla.id }), "invalid_argument"],
      [secondAs({ p_to_user_id: carla.id }), "invalid_argument"],
      [secondAs({ p_operation_id: usedOperation }), "invalid_argument"],
      [secondAs({ p_epoch: 2 }), "stale_epoch"],
      [secondAs({ p_money_ct: hex(2000) }), "invalid_argument"],
      // Only a null undoes the whole payment. JSON leaves an undefined one out.
      [secondIs(undefined), "invalid_argument"],
      [secondIs(JSON.stringify(kept)), "invalid_argument"],
      [secondIs([kept]), "invalid_argument"],
      [secondIs(false), "invalid_argument"],
      [{ ...own, p_corrections: [...own.p_corrections, "corrected"] }, "invalid_argument"],
      [{ ...own, p_corrections: [own.p_corrections[0], own.p_corrections[0]] }, "settlement_voided"],
      [{ ...own, p_corrections: [own.p_corrections[0], correction(randomUUID(), null)] }, "settlement_not_found"],
      [{ ...own, p_corrections: [] }, "invalid_argument"],
      [{ ...own, p_corrections: {} }, "invalid_argument"],
      [{ ...own, p_expected_last_seq: null }, "invalid_argument"],
    ];
    for (const [args, code] of refusals) {
      expect(await expectRpcError(aliceClient.rpc("correct_payments", args))).toBe(code);
      expect(await stored(groupId)).toEqual(untouched);
    }

    const asText = { ...withBill, p_corrections: secondIs(JSON.stringify(kept)).p_corrections };
    expect(await expectRpcError(aliceClient.rpc("append_corrected_expense_version", asText))).toBe("invalid_argument");
    expect(await stored(groupId)).toEqual(untouched);
    const oldKeys = { ...withBill, p_version: { ...withBill.p_version, p_epoch: 2 } };
    expect(await expectRpcError(aliceClient.rpc("append_corrected_expense_version", oldKeys))).toBe("stale_epoch");
    expect(await stored(groupId)).toEqual(untouched);
  });

  it("refuses both when anything landed since the device checked", async () => {
    const { groupId, own, withBill } = await brunoPaidTwice();
    await rpcOk(brunoClient, "append_settlement", byBruno(groupId));
    const before = await stored(groupId);
    expect(await expectRpcError(aliceClient.rpc("correct_payments", own))).toBe("stale_version");
    expect(await expectRpcError(aliceClient.rpc("append_corrected_expense_version", withBill))).toBe("stale_version");
    expect(await stored(groupId)).toEqual(before);
  });

  it("writes a bill with nothing to correct only on the ledger the device checked", async () => {
    const { first, second, withBill, groupId } = await brunoPaidTwice();
    const alone = { ...withBill, p_corrections: [] };
    const doraClient: SupabaseClient = authenticateAs(dora);
    expect(await expectRpcError(doraClient.rpc("append_corrected_expense_version", alone))).toBe("not_a_member");

    await rpcOk(aliceClient, "append_corrected_expense_version", alone);

    expect(await stored(groupId)).toEqual(
      new Map([
        [first.settlementId, false],
        [second.settlementId, false],
        ["version 1", false],
        ["version 2", false],
      ]),
    );
  });

  it("refuses a bill with nothing to correct once a payment landed", async () => {
    const { first, second, withBill, groupId } = await brunoPaidTwice();
    const third = await rpcOk<SettlementResult>(brunoClient, "append_settlement", byBruno(groupId));

    const alone = { ...withBill, p_corrections: [] };

    expect(await expectRpcError(aliceClient.rpc("append_corrected_expense_version", alone))).toBe("stale_version");
    expect(await stored(groupId)).toEqual(
      new Map([
        [first.settlementId, false],
        [second.settlementId, false],
        [third.settlementId, false],
        ["version 1", false],
      ]),
    );
  });

  it("corrects 200 payments in one call, and never 201", async () => {
    const { first, second, groupId } = await brunoPaidTwice();
    const more: SettlementResult[] = [];
    for (let index = 0; index < 198; index += 1) {
      more.push(await rpcOk<SettlementResult>(brunoClient, "append_settlement", byBruno(groupId)));
    }
    const all = [first, second, ...more];
    const own = {
      p_group_id: groupId,
      p_corrections: all.map(({ settlementId }) => correction(settlementId, null)),
      p_expected_last_seq: all[199].ledgerVersion,
    };
    const tooMany = { ...own, p_corrections: Array.from({ length: 201 }, () => own.p_corrections[0]) };
    expect(await expectRpcError(aliceClient.rpc("correct_payments", tooMany))).toBe("invalid_argument");

    await rpcOk(aliceClient, "correct_payments", own);

    const [counted] = await queryRows(
      "select count(*)::int as undone from public.ledger_settlements where group_id = $1 and void_seq is not null",
      [groupId],
    );
    expect(counted).toEqual({ undone: 200 });
  });

  it("does not answer a correction undone after the version was saved", async () => {
    const { first, second, withBill, groupId } = await brunoPaidTwice();
    const [undoFirst] = withBill.p_corrections;
    await rpcOk(aliceClient, "append_expense_version", withBill.p_version);
    await rpcOk(aliceClient, "append_settlement_void", {
      p_settlement_id: first.settlementId,
      p_author_generation: 1,
      p_signature: undoFirst.p_signature,
    });

    const call = aliceClient.rpc("append_corrected_expense_version", { ...withBill, p_corrections: [undoFirst] });

    expect(await expectRpcError(call)).toBe("stale_version");
    expect(await stored(groupId)).toEqual(
      new Map([
        [first.settlementId, true],
        [second.settlementId, false],
        ["version 1", false],
        ["version 2", false],
      ]),
    );
  });

  it("does not answer a correction for a version saved without it", async () => {
    const { first, second, withBill, groupId } = await brunoPaidTwice();
    await rpcOk(aliceClient, "append_expense_version", withBill.p_version);

    expect(await expectRpcError(aliceClient.rpc("append_corrected_expense_version", withBill))).toBe("stale_version");
    expect(await stored(groupId)).toEqual(
      new Map([
        [first.settlementId, false],
        [second.settlementId, false],
        ["version 1", false],
        ["version 2", false],
      ]),
    );
  });

  it("does not answer other corrections than the ones written before the version", async () => {
    const { first, second, kept, withBill } = await brunoPaidTwice();
    await rpcOk(aliceClient, "append_corrected_expense_version", withBill);
    const [undoFirst, keepSecond] = withBill.p_corrections;
    const others = [
      [{ ...undoFirst, p_signature: hex(64) }, keepSecond],
      [undoFirst, correction(second.settlementId, { ...kept, p_signature: hex(64) })],
    ];

    for (const p_corrections of others) {
      const call = aliceClient.rpc("append_corrected_expense_version", { ...withBill, p_corrections });
      expect(await expectRpcError(call)).toBe("stale_version");
    }
    expect(undoFirst.p_settlement_id).toBe(first.settlementId);
  });

  it("is only for whoever received the payment, in its own group", async () => {
    const { own, withBill } = await brunoPaidTwice();
    const elsewhere = await brunoPaidTwice();
    const calls: [string, object][] = [
      ["correct_payments", own],
      ["append_corrected_expense_version", withBill],
    ];
    const doraClient: SupabaseClient = authenticateAs(dora);
    const anon: SupabaseClient = anonymousVisitor();
    for (const [name, args] of calls) {
      expect((await anon.rpc(name, args)).error?.message).toMatch(/permission denied/i);
      expect(await expectRpcError(doraClient.rpc(name, args))).toBe("not_a_member");
      expect(await expectRpcError(carlaClient.rpc(name, args))).toBe("settlement_not_found");
      expect(await expectRpcError(brunoClient.rpc(name, args))).toBe("settlement_not_found");
      const notHere = { ...args, p_corrections: elsewhere.own.p_corrections };
      expect(await expectRpcError(aliceClient.rpc(name, notHere))).toBe("settlement_not_found");
    }
  });
});

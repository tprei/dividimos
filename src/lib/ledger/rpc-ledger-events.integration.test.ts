import { describe, expect, it } from "vitest";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("ledger event positions", () => {
  it("records the exact fact seq on each encrypted financial event and nothing on replays", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const payment = {
      groupId, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID(), fromKind: "user" as const,
      fromId: bruno.id, toUserId: ana.id, amountCents: 800, allowOverpay: false,
    };
    const created = await owner.createExpense(meal);
    await expect(owner.createExpense(meal)).resolves.toMatchObject({ ledgerVersion: created.ledgerVersion, eventId: null });
    const acks: { ledgerVersion: number; eventId: number | null }[] = [
      created,
      await peer.editExpense({ ...meal, header: { ...meal.header, title: "Almoço e café" } }),
      await peer.recordSettlement(payment),
    ];
    await expect(peer.recordSettlement(payment)).resolves.toMatchObject({ ledgerVersion: acks[2].ledgerVersion, eventId: null });
    acks.push(await owner.voidSettlement(payment), await peer.deleteExpense(meal), await owner.restoreExpense(meal));

    const { rows } = await withPg((db) => db.query<{ id: string; ledger_seq: string | null }>(
      "SELECT id::text, ledger_seq::text FROM public.group_events WHERE group_id = $1 ORDER BY id", [groupId]));
    expect(rows.filter(({ ledger_seq }) => ledger_seq !== null).map(({ id, ledger_seq }) => [Number(id), Number(ledger_seq)]))
      .toEqual(acks.map(({ eventId, ledgerVersion }) => [eventId, ledgerVersion]));
  });
});

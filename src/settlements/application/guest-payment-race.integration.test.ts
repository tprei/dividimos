import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { editExpense } from "@/expenses/application/save-expense";
import { newEditIntent } from "@/ledger/application/write-intent";
import { balancesOf } from "@/ledger/domain/group-balances";
import { paymentsOf } from "@/ledger/domain/ledger-views";
import { recordSettlement } from "@/settlements/application/save-payment";
import { createKeyedGroup, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { guestPays, openApp } from "@/test/hooked-browser-app";
import { host } from "@/test/hooked-browser";

vi.mock("@supabase/ssr", async () => {
  const { hookedBrowserClient } = await import("@/test/hooked-browser");
  return { createBrowserClient: hookedBrowserClient };
});

/** Ana, Bia and Caio, with keys, in one group. */
async function trio() {
  const [ana, bia, caio] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bia, caio] });
  const [anaActor, biaActor, caioActor] = await Promise.all([
    createE2eeActor(ana),
    createE2eeActor(bia),
    createE2eeActor(caio),
  ]);
  return { ana, bia, caio, groupId, anaActor, biaActor, caioActor };
}

/** What the group's facts make of it for this person's device. */
async function ledgerOf(actor: E2eeActor, groupId: string) {
  const state = await actor.sync(groupId);
  const nets = new Map(balancesOf(state).map(({ participantId, netCents }) => [participantId, netCents]));
  return {
    state,
    payments: paymentsOf(state).map(({ toUserId, amountCents }) => [toUserId, amountCents]),
    owes: (participantId: string) => 0 - (nets.get(participantId) ?? 0),
  };
}

/** João, a guest, owes Ana R$ 100,00 and has not paid. Ana is on the screen that lowers it to R$ 50,00. */
async function joaoUnpaid() {
  const group = await trio();
  const { ana, groupId, anaActor } = group;
  const guestId = crypto.randomUUID();
  const people = [ana.id, { guestId, displayName: "João" }];
  const bill = splitExpense(groupId, people, [0, 10_000]);
  await anaActor.createExpense(bill);
  await openApp(anaActor, groupId);
  const lower = splitExpense(groupId, people, [0, 5000]);
  const lowerTheBill = () =>
    editExpense(
      newEditIntent({
        groupId,
        expenseId: bill.expenseId,
        expectedVersionNo: 1,
        header: lower.header,
        payload: lower.payload,
      }),
    );
  const shown = async () => {
    const ledger = await ledgerOf(anaActor, groupId);
    return {
      part: ledger.state.expenses.get(bill.expenseId)?.current?.money.shares[1],
      payments: ledger.payments,
      owes: ledger.owes(guestId),
    };
  };
  return { ...group, guestId, lowerTheBill, shown };
}

/** Ana owes Bia R$ 30,00 and Caio R$ 70,00. */
async function anaOwes() {
  const group = await trio();
  const { ana, bia, caio, groupId, anaActor, biaActor, caioActor } = group;
  await biaActor.createExpense(splitExpense(groupId, [bia.id, ana.id], [0, 3000]));
  await caioActor.createExpense(splitExpense(groupId, [caio.id, ana.id], [0, 7000]));
  await openApp(anaActor, groupId);
  const payBia = (amountCents: number, operationId: string = crypto.randomUUID()) =>
    recordSettlement({
      groupId,
      operationId,
      from: { kind: "user", id: ana.id },
      toUserId: bia.id,
      amountCents,
      allowOverpay: true,
    });
  return { ...group, payBia };
}

beforeEach(() => {
  host.offline = false;
  host.onWrite = null;
});

describe.skipIf(!isIntegrationTestReady)("a guest's bill lowered while something else lands", () => {
  it("is refused when the guest's payment landed first and would leave them to be paid back", async () => {
    const { bia, groupId, guestId, biaActor, lowerTheBill, shown } = await joaoUnpaid();
    host.onWrite = async () => {
      await biaActor.recordSettlement(guestPays(groupId, guestId, bia.id, 8000));
      return "arrives";
    };

    await expect(lowerTheBill()).rejects.toMatchObject({ code: "guest_would_be_owed" });

    expect(await shown()).toEqual({ part: 10_000, payments: [[bia.id, 8000]], owes: 2000 });
  });

  it("is saved by itself when what landed is another bill", async () => {
    const { ana, groupId, anaActor, lowerTheBill, shown } = await joaoUnpaid();
    const before = (await anaActor.sync(groupId)).lastSeq;
    const other = splitExpense(groupId, [ana.id], [900]);
    let afterTheOther = before;
    host.onWrite = async () => {
      await anaActor.createExpense(other);
      afterTheOther = (await anaActor.sync(groupId)).lastSeq;
      return "arrives";
    };
    const requests = vi.spyOn(anaActor.client, "rpc");

    await lowerTheBill();

    const sentOn = requests.mock.calls.flatMap(([name, args]) =>
      name === "append_corrected_expense_version" && args && "p_expected_last_seq" in args
        ? [args.p_expected_last_seq]
        : [],
    );
    expect(sentOn).toEqual([before, afterTheOther]);
    expect(afterTheOther).toBeGreaterThan(before);
    expect((await anaActor.sync(groupId)).expenses.get(other.expenseId)?.current?.money.totalCents).toBe(900);
    expect(await shown()).toEqual({ part: 5000, payments: [], owes: 5000 });
  });
});

describe.skipIf(!isIntegrationTestReady)("a payment while something else lands", () => {
  it("never pays more than the debt that is left, even when paying past what the receiver is owed", async () => {
    const { ana, caio, groupId, anaActor, caioActor, payBia } = await anaOwes();
    host.onWrite = async () => {
      await caioActor.recordSettlement(payment({ groupId, fromId: ana.id, toUserId: caio.id, amountCents: 7000 }));
      return "arrives";
    };

    await expect(payBia(10_000)).rejects.toMatchObject({ code: "amount_exceeds_debt" });

    const ledger = await ledgerOf(anaActor, groupId);
    expect(ledger.payments).toEqual([[caio.id, 7000]]);
    expect(ledger.owes(ana.id)).toBe(3000);
  });

  it("stores only one of two payments of a guest's whole debt recorded at once", async () => {
    const { bia, groupId, guestId, anaActor, biaActor } = await joaoUnpaid();
    host.onWrite = async () => {
      await biaActor.recordSettlement(guestPays(groupId, guestId, bia.id, 10_000));
      return "arrives";
    };
    const { operationId } = guestPays(groupId, guestId, anaActor.userId, 10_000);

    await expect(
      recordSettlement({
        groupId,
        operationId,
        from: { kind: "guest", id: guestId },
        toUserId: anaActor.userId,
        amountCents: 10_000,
        allowOverpay: true,
      }),
    ).rejects.toMatchObject({ code: "amount_exceeds_debt" });

    const ledger = await ledgerOf(anaActor, groupId);
    expect(ledger.payments).toEqual([[bia.id, 10_000]]);
    expect(ledger.owes(guestId)).toBe(0);
  });

  it("stores one payment when its answer was lost and it is sent again after another fact", async () => {
    const { ana, bia, groupId, anaActor, biaActor, payBia } = await anaOwes();
    const operationId = crypto.randomUUID();
    host.onWrite = async () => "answer is lost";
    await expect(payBia(3000, operationId)).rejects.toMatchObject({ code: "network" });
    await biaActor.createExpense(splitExpense(groupId, [bia.id], [900]));

    await expect(payBia(3000, operationId)).resolves.toMatchObject({ settlementId: operationId, eventId: null });

    const ledger = await ledgerOf(anaActor, groupId);
    expect(ledger.payments).toEqual([[bia.id, 3000]]);
    expect(ledger.owes(ana.id)).toBe(7000);
  });
});

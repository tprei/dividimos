import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteExpense, editExpense } from "@/expenses/application/save-expense";
import { newDeleteIntent, newEditIntent } from "@/ledger/application/write-intent";
import { billDeletion } from "@/settlements/domain/bill-deletion";
import { debtsToViewerAfter } from "@/settlements/domain/debts-after";
import { agreedCorrections, guestRefunds } from "@/settlements/domain/guest-refund";
import { recordSettlement } from "@/settlements/application/save-payment";
import { useAppStore } from "@/store/app-store";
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

beforeEach(() => {
  host.offline = false;
  host.onWrite = null;
});

async function anaAndBia() {
  const [ana, bia] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
  const [anaActor, biaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bia)]);
  return { ana, bia, groupId, anaActor, biaActor };
}

/** The delete question as Ana reads it now. */
function askToDelete(groupId: string, expenseId: string, viewerId: string) {
  const group = useAppStore.getState().groups[groupId];
  const deletion = billDeletion(group, expenseId, viewerId);
  const corrections = agreedCorrections(
    deletion?.refunds ?? [],
    viewerId,
    { expenseId, shares: new Map() },
    {
      shown: deletion?.debtsAfter ?? [],
      on: (money) => billDeletion({ ...group, ...money }, expenseId, viewerId)?.debtsAfter ?? [],
    },
  );
  return newDeleteIntent({ groupId, expenseId, corrections });
}

const lifecycleOf = async (actor: E2eeActor, groupId: string, expenseId: string) =>
  (await actor.sync(groupId)).expenses.get(expenseId)?.current?.lifecycle;

describe.skipIf(!isIntegrationTestReady)("changing a bill while somebody records a payment", () => {
  it.each(["before the delete is prepared", "while the delete is on its way"])(
    "keeps a bill that was paid %s, so the payment can be undone first",
    async (moment) => {
      const { ana, bia, groupId, anaActor, biaActor } = await anaAndBia();
      const bill = splitExpense(groupId, [ana.id, bia.id], [300, 700]);
      await anaActor.createExpense(bill);
      await openApp(anaActor, groupId);
      const deletion = askToDelete(groupId, bill.expenseId, ana.id);
      const pay = () =>
        recordSettlement({
          groupId,
          operationId: crypto.randomUUID(),
          from: { kind: "user", id: bia.id },
          toUserId: ana.id,
          amountCents: 700,
          billId: bill.expenseId,
        });
      if (moment === "before the delete is prepared") await pay();
      else
        host.onWrite = async () => {
          await pay();
          return "arrives";
        };

      await expect(deleteExpense(deletion)).rejects.toMatchObject({ code: "refund_changed" });

      expect(await lifecycleOf(biaActor, groupId, bill.expenseId)).toBe("active");
    },
  );

  it("asks again instead of deleting once Ana would owe what Bia paid meanwhile", async () => {
    const { ana, bia, groupId, anaActor, biaActor } = await anaAndBia();
    const bill = splitExpense(groupId, [ana.id, bia.id], [300, 700]);
    await anaActor.createExpense(bill);
    await openApp(anaActor, groupId);
    const deletion = askToDelete(groupId, bill.expenseId, ana.id);

    await biaActor.recordSettlement(payment({ groupId, fromId: bia.id, toUserId: ana.id, amountCents: 700 }));

    await expect(deleteExpense(deletion)).rejects.toMatchObject({ code: "refund_changed" });
    expect(await lifecycleOf(biaActor, groupId, bill.expenseId)).toBe("active");
  });

  it("asks again instead of saving once somebody would owe Ana what the dialog did not show", async () => {
    const { ana, bia, groupId, anaActor, biaActor } = await anaAndBia();
    const guestId = crypto.randomUUID();
    const joao = { guestId, displayName: "João" };
    const bill = splitExpense(groupId, [ana.id, joao], [2000, 8000]);
    await anaActor.createExpense(bill);
    await biaActor.createExpense(splitExpense(groupId, [bia.id, ana.id], [0, 1000]));
    await anaActor.recordSettlement(guestPays(groupId, guestId, ana.id, 8000));
    await openApp(anaActor, groupId);
    // João's part goes down and Bia joins with R$ 6,00, less than the R$ 10,00 Ana owes her.
    const lower = splitExpense(groupId, [ana.id, joao, bia.id], [2000, 3000, 600]);
    const group = useAppStore.getState().groups[groupId];
    const changed = { expenseId: bill.expenseId, shares: new Map([[guestId, 3000]]) };
    const saved = { expenseId: bill.expenseId, payload: lower.payload };
    const refunds = guestRefunds(group, ana.id, changed);
    const shown = debtsToViewerAfter(group, ana.id, saved, refunds);
    const edit = newEditIntent({
      groupId,
      expenseId: bill.expenseId,
      expectedVersionNo: 1,
      header: lower.header,
      payload: lower.payload,
      corrections: agreedCorrections(refunds, ana.id, changed, {
        shown,
        on: (money) => debtsToViewerAfter({ ...group, ...money }, ana.id, saved, refunds),
      }),
    });
    expect(shown).toEqual([]);

    await anaActor.recordSettlement({
      ...payment({ groupId, fromId: ana.id, toUserId: bia.id, amountCents: 1000 }),
      allowOverpay: true,
    });

    await expect(editExpense(edit)).rejects.toMatchObject({ code: "refund_changed" });
    expect((await biaActor.sync(groupId)).expenses.get(bill.expenseId)?.current?.versionNo).toBe(1);
  });
});

import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteExpense, editExpense } from "@/expenses/application/save-expense";
import { loadGroup } from "@/groups/application/load-group";
import { renameGroup } from "@/groups/application/rename-group";
import { newDeleteIntent, newEditIntent } from "@/ledger/application/write-intent";
import { balancesOf } from "@/ledger/domain/group-balances";
import { paymentsOf } from "@/ledger/domain/ledger-views";
import { billDeletion } from "@/settlements/domain/bill-deletion";
import { debtsToViewerAfter } from "@/settlements/domain/debts-after";
import { agreedCorrections, guestRefunds } from "@/settlements/domain/guest-refund";
import { recordSettlement } from "@/settlements/application/save-payment";
import { useAppStore } from "@/store/app-store";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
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

/** João, a guest, owes R$ 80,00 of a R$ 100,00 bill and paid it. Ana is about to lower his part to R$ 30,00. */
async function guestWhoPaid(paid: readonly number[] = [8000]) {
  const [ana, joao] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
  const [anaActor, joaoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(joao)]);
  const guestId = crypto.randomUUID();
  const people = [ana.id, { guestId, displayName: "João" }];
  const bill = splitExpense(groupId, people, [2000, 8000]);
  await anaActor.createExpense(bill);
  for (const amountCents of paid) await anaActor.recordSettlement(guestPays(groupId, guestId, ana.id, amountCents));
  const claim = await prepareActorClaim(anaActor, {
    groupId,
    guestId,
    versionNo: 1,
    epoch: 1,
    preview: { displayName: "João", expenseTitle: "Almoço", shareCents: 8000 },
  });
  const link = await claim.send();
  await openApp(anaActor, groupId);

  const lower = splitExpense(groupId, people, [2000, 3000]);
  /** What the dialog asks Ana with the numbers on her screen. Null when nobody gets money back. */
  const ask = (shares: ReadonlyMap<string, number>) => {
    const changed = { expenseId: bill.expenseId, shares };
    const refunds = guestRefunds(useAppStore.getState().groups[groupId], ana.id, changed);
    return refunds.length === 0 ? null : agreedCorrections(refunds, ana.id, changed, { shown: [], on: () => [] });
  };
  const askToLower = () =>
    newEditIntent({
      groupId,
      expenseId: bill.expenseId,
      expectedVersionNo: 1,
      header: lower.header,
      payload: lower.payload,
      corrections: ask(new Map([[guestId, 3000]])),
    });
  const edit = askToLower();
  /** What everybody's device makes of the group: the payments, João's part of the bill and what he owes. */
  const shownTo = async (actor: E2eeActor, joaoId: string) => {
    const state = await actor.sync(groupId);
    const current = state.expenses.get(bill.expenseId)?.current;
    return {
      payments: paymentsOf(state)
        .map(({ fromId, amountCents }) => [fromId, amountCents])
        .sort(),
      part: current?.lifecycle === "deleted" ? null : current?.money.shares[1],
      owes: 0 - (balancesOf(state).find(({ participantId }) => participantId === joaoId)?.netCents ?? 0),
    };
  };
  return {
    ana,
    joao,
    groupId,
    guestId,
    bill,
    lower,
    anaActor,
    joaoActor,
    lowerTheBill: () => editExpense(edit),
    /** The same change after Ana read the numbers again. */
    lowerTheBillAgain: async () => {
      await loadGroup(groupId);
      const again = askToLower();
      await editExpense(again);
      return again.corrections?.changes ?? null;
    },
    deleteTheBill: () =>
      deleteExpense(newDeleteIntent({ groupId, expenseId: bill.expenseId, corrections: ask(new Map()) })),
    claimGuest: () => joaoActor.claimGuest({ token: link.token, linkKey: link.linkKey }),
    reopenApp: () => openApp(anaActor, groupId),
    shown: (joaoId = guestId) => shownTo(anaActor, joaoId),
    shownToJoao: () => shownTo(joaoActor, joao.id),
  };
}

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

describe.skipIf(!isIntegrationTestReady)("lowering a bill a guest already paid", () => {
  it.each([
    ["one payment", [8000], [3000]],
    ["the payments it takes, and leaves the others alone", [2000, 1000, 5000], [2000, 1000]],
    ["several payments when none covers it alone", [4000, 4000], [3000]],
  ])("corrects %s in the same write", async (_name, paid, kept) => {
    const { guestId, lowerTheBill, shown } = await guestWhoPaid(paid);
    await lowerTheBill();
    expect(await shown()).toEqual({ payments: kept.map((cents) => [guestId, cents]).sort(), part: 3000, owes: 0 });
  });

  it.each([
    ["one payment", [8000]],
    ["several payments", [4000, 4000]],
  ])("changes nothing when the app closes before %s and the bill got there", async (_name, paid) => {
    const { guestId, lowerTheBill, reopenApp, shown } = await guestWhoPaid(paid);
    const before = { payments: paid.map((cents) => [guestId, cents]), part: 8000, owes: 0 };
    host.onWrite = async () => "request is lost";
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "network" });
    await reopenApp();
    expect(await shown()).toEqual(before);
  });

  it.each([
    ["one payment", [8000]],
    ["several payments", [4000, 4000]],
  ])("keeps all of it when the app closes before the answer came, with %s", async (_name, paid) => {
    const { guestId, lowerTheBill, reopenApp, shown } = await guestWhoPaid(paid);
    const after = { payments: [[guestId, 3000]], part: 3000, owes: 0 };
    host.onWrite = async () => "answer is lost";
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "network" });
    expect(await shown()).toEqual(after);
    await lowerTheBill();
    expect(await shown()).toEqual(after);
    await reopenApp();
    expect(await shown()).toEqual(after);
  });

  it("goes through once the connection is back", async () => {
    const { guestId, lowerTheBill, shown } = await guestWhoPaid();
    host.onWrite = async () => "request is lost";
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "network" });
    host.offline = true;
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "network" });
    host.offline = false;
    expect(await shown()).toMatchObject({ payments: [[guestId, 8000]], part: 8000 });
    await lowerTheBill();
    expect(await shown()).toEqual({ payments: [[guestId, 3000]], part: 3000, owes: 0 });
  });

  it("does the same when the bill is deleted", async () => {
    const { guestId, deleteTheBill, reopenApp, shown } = await guestWhoPaid([4000, 4000]);
    host.onWrite = async () => "request is lost";
    await expect(deleteTheBill()).rejects.toMatchObject({ code: "network" });
    await reopenApp();
    expect(await shown()).toMatchObject({ payments: [4000, 4000].map((cents) => [guestId, cents]), part: 8000 });
    await deleteTheBill();
    expect(await shown()).toEqual({ payments: [], part: null, owes: 0 });
  });

  it("still works when the last thing that happened was a new name for the group", async () => {
    const { groupId, guestId, lowerTheBill, shown } = await guestWhoPaid();
    await renameGroup(groupId, "Casa em Floripa");
    await lowerTheBill();
    expect(await shown()).toEqual({ payments: [[guestId, 3000]], part: 3000, owes: 0 });
  });

  it("goes on by itself when what landed meanwhile changes nobody's money back", async () => {
    const { ana, anaActor, groupId, guestId, lowerTheBill, shown } = await guestWhoPaid();
    host.onWrite = async () => {
      await anaActor.createExpense(splitExpense(groupId, [ana.id], [900]));
      return "arrives";
    };
    await lowerTheBill();
    expect(await shown()).toEqual({ payments: [[guestId, 3000]], part: 3000, owes: 0 });
  });

  it.each([
    ["before Ana confirms", true],
    ["while Ana's answer is on its way", false],
  ])("asks again when another bill of the guest lands %s", async (_name, before) => {
    const { ana, anaActor, groupId, guestId, lowerTheBill, lowerTheBillAgain, shown } = await guestWhoPaid();
    const addDinner = async () => {
      const joao = { guestId, displayName: "João" };
      await anaActor.createExpense(splitExpense(groupId, [ana.id, joao], [2000, 4000]));
      return "arrives" as const;
    };
    if (before) await addDinner();
    else host.onWrite = addDinner;
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "refund_changed" });
    expect(await shown()).toEqual({ payments: [[guestId, 8000]], part: 8000, owes: 4000 });

    expect(await lowerTheBillAgain()).toEqual([{ paymentId: expect.any(String), keptCents: 7000 }]);
    expect(await shown()).toEqual({ payments: [[guestId, 7000]], part: 3000, owes: 0 });
  });

  it("asks again when the guest claimed meanwhile, and then somebody with an account can be owed", async () => {
    const { joao, claimGuest, lowerTheBill, lowerTheBillAgain, shown, shownToJoao } = await guestWhoPaid();
    host.onWrite = async () => {
      await claimGuest();
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "refund_changed" });
    expect(await shown(joao.id)).toEqual({ payments: [[joao.id, 8000]], part: 8000, owes: 0 });

    expect(await lowerTheBillAgain()).toBeNull();
    const after = { payments: [[joao.id, 8000]], part: 3000, owes: -5000 };
    expect(await shown(joao.id)).toEqual(after);
    expect(await shownToJoao()).toEqual(after);
  });

  it("changes nothing and says why when they claimed and left the group", async () => {
    const { joao, joaoActor, groupId, claimGuest, lowerTheBill, lowerTheBillAgain, shown } = await guestWhoPaid();
    host.onWrite = async () => {
      await claimGuest();
      expect((await joaoActor.client.rpc("leave_group", { p_group_id: groupId })).error).toBeNull();
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "refund_changed" });
    await expect(lowerTheBillAgain()).rejects.toMatchObject({ code: "former_member_balance" });
    expect(await shown(joao.id)).toMatchObject({ payments: [[joao.id, 8000]], part: 8000 });
  });

  it("changes nothing when another phone corrected the payment first", async () => {
    const { ana, anaActor, groupId, guestId, lowerTheBill, shown } = await guestWhoPaid();
    host.onWrite = async () => {
      const [{ id }] = paymentsOf(await anaActor.sync(groupId));
      await anaActor.voidSettlement({ groupId, settlementId: id });
      await anaActor.recordSettlement(guestPays(groupId, guestId, ana.id, 7000));
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "refund_changed" });
    expect(await shown()).toEqual({ payments: [[guestId, 7000]], part: 8000, owes: 1000 });
  });

  it("changes nothing when another phone changed the bill first", async () => {
    const { anaActor, bill, guestId, lowerTheBill, shown } = await guestWhoPaid();
    host.onWrite = async () => {
      await anaActor.editExpense({ ...bill, expectedVersionNo: 1, header: { ...bill.header, title: "Jantar" } });
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "stale_version" });
    expect(await shown()).toEqual({ payments: [[guestId, 8000]], part: 8000, owes: 0 });
  });

  it("doesn't take the same bill saved on another phone, with another refund, for its own", async () => {
    const { ana, anaActor, bill, groupId, guestId, lower, lowerTheBill, shown } = await guestWhoPaid();
    host.onWrite = async () => {
      const [{ id }] = paymentsOf(await anaActor.sync(groupId));
      await anaActor.voidSettlement({ groupId, settlementId: id });
      await anaActor.recordSettlement(guestPays(groupId, guestId, ana.id, 2000));
      await anaActor.editExpense({ ...lower, expenseId: bill.expenseId, expectedVersionNo: 1 });
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "stale_version" });
    await loadGroup(groupId);
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "stale_version" });
    expect(await shown()).toEqual({ payments: [[guestId, 2000]], part: 3000, owes: 1000 });
  });

  it("keeps a payment that is larger than what its receiver alone is owed", async () => {
    const [ana, bia] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
    const [anaActor, biaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bia)]);
    const guestId = crypto.randomUUID();
    const joao = { guestId, displayName: "João" };
    const anas = splitExpense(groupId, [ana.id, bia.id, joao], [0, 0, 9000]);
    await anaActor.createExpense(anas);
    await biaActor.createExpense(splitExpense(groupId, [bia.id, joao], [0, 1000]));
    await biaActor.recordSettlement(guestPays(groupId, guestId, bia.id, 5000));

    await openApp(biaActor, groupId);
    const lower = splitExpense(groupId, [ana.id, bia.id, joao], [0, 0, 2000]);
    const changed = { expenseId: anas.expenseId, shares: new Map([[guestId, 2000]]) };
    const refunds = guestRefunds(useAppStore.getState().groups[groupId], bia.id, changed);
    await editExpense(
      newEditIntent({
        groupId,
        expenseId: anas.expenseId,
        expectedVersionNo: 1,
        header: lower.header,
        payload: lower.payload,
        corrections: agreedCorrections(refunds, bia.id, changed, { shown: [], on: () => [] }),
      }),
    );
    // João owes R$ 30,00 and had paid Bia R$ 50,00, more than the R$ 10,00 he owes on her bill.
    expect(paymentsOf(await anaActor.sync(groupId))).toMatchObject([{ toUserId: bia.id, amountCents: 3000 }]);
  });
});

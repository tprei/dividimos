import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteExpense, editExpense } from "@/expenses/application/save-expense";
import { loadGroup } from "@/groups/application/load-group";
import { renameGroup } from "@/groups/application/rename-group";
import { newDeleteIntent, newEditIntent } from "@/ledger/application/write-intent";
import { balancesOf } from "@/ledger/domain/group-balances";
import { paymentsOf } from "@/ledger/domain/ledger-views";
import { correctPayments } from "@/settlements/application/correct-payments";
import { agreedCorrections, guestRefunds } from "@/settlements/domain/guest-refund";
import type { Database } from "@/shared/backend/database";
import { startNewSession } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import type { E2eeActor } from "@/test/e2ee-actor";
import { enterBrowserAs } from "@/test/e2ee-browser";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type BrowserRpc = SupabaseClient<Database>["rpc"];
type Answer = "arrives" | "request is lost" | "answer is lost";

const host = vi.hoisted(
  (): {
    client: SupabaseClient<Database> | null;
    offline: boolean;
    /** Runs before the write that corrects payments, and decides what the connection does to it. */
    onCorrection: (() => Promise<Answer>) | null;
  } => ({ client: null, offline: false, onCorrection: null }),
);

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (...args: Parameters<BrowserRpc>) => {
      const { client } = host;
      if (client === null) throw new Error("the host has no session");
      const lost = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
      const corrects = ["correct_payments", "append_corrected_expense_version"].includes(args[0]);
      const hook = corrects ? host.onCorrection : null;
      const answer = (async () => {
        if (host.offline) return lost;
        host.onCorrection = hook === null ? host.onCorrection : null;
        const connection = hook === null ? "arrives" : await hook();
        if (connection === "request is lost") return lost;
        const response = await client.rpc(...args);
        return connection === "answer is lost" ? lost : response;
      })();
      return Object.assign(answer, { abortSignal: () => answer });
    },
  }),
}));

async function openApp(actor: E2eeActor, groupId: string): Promise<void> {
  startNewSession();
  host.client = actor.client;
  await enterBrowserAs(actor);
  await loadGroup(groupId);
}

const payment = (groupId: string, guestId: string, toUserId: string, amountCents: number) => {
  const settlementId = crypto.randomUUID();
  return {
    groupId,
    settlementId,
    operationId: settlementId,
    fromKind: "guest" as const,
    fromId: guestId,
    toUserId,
    amountCents,
    allowOverpay: true,
  };
};

/** João, a guest, owes R$ 80,00 of a R$ 100,00 bill and paid it. Ana is about to lower his part to R$ 30,00. */
async function guestWhoPaid(paid: readonly number[] = [8000]) {
  const [ana, joao] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
  const [anaActor, joaoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(joao)]);
  const guestId = crypto.randomUUID();
  const people = [ana.id, { guestId, displayName: "João" }];
  const bill = splitExpense(groupId, people, [2000, 8000]);
  await anaActor.createExpense(bill);
  for (const amountCents of paid) await anaActor.recordSettlement(payment(groupId, guestId, ana.id, amountCents));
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
    return refunds.length === 0 ? null : agreedCorrections(refunds, ana.id, changed);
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
  host.onCorrection = null;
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
    host.onCorrection = async () => "request is lost";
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
    host.onCorrection = async () => "answer is lost";
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "network" });
    expect(await shown()).toEqual(after);
    await lowerTheBill();
    expect(await shown()).toEqual(after);
    await reopenApp();
    expect(await shown()).toEqual(after);
  });

  it("goes through once the connection is back", async () => {
    const { guestId, lowerTheBill, shown } = await guestWhoPaid();
    host.onCorrection = async () => "request is lost";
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
    host.onCorrection = async () => "request is lost";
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
    host.onCorrection = async () => {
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
    else host.onCorrection = addDinner;
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "refund_changed" });
    expect(await shown()).toEqual({ payments: [[guestId, 8000]], part: 8000, owes: 4000 });

    expect(await lowerTheBillAgain()).toEqual([{ paymentId: expect.any(String), keptCents: 7000 }]);
    expect(await shown()).toEqual({ payments: [[guestId, 7000]], part: 3000, owes: 0 });
  });

  it("asks again when the guest claimed meanwhile, and then somebody with an account can be owed", async () => {
    const { joao, claimGuest, lowerTheBill, lowerTheBillAgain, shown, shownToJoao } = await guestWhoPaid();
    host.onCorrection = async () => {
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
    host.onCorrection = async () => {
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
    host.onCorrection = async () => {
      const [{ id }] = paymentsOf(await anaActor.sync(groupId));
      await anaActor.voidSettlement({ groupId, settlementId: id });
      await anaActor.recordSettlement(payment(groupId, guestId, ana.id, 7000));
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "refund_changed" });
    expect(await shown()).toEqual({ payments: [[guestId, 7000]], part: 8000, owes: 1000 });
  });

  it("changes nothing when another phone changed the bill first", async () => {
    const { anaActor, bill, guestId, lowerTheBill, shown } = await guestWhoPaid();
    host.onCorrection = async () => {
      await anaActor.editExpense({ ...bill, expectedVersionNo: 1, header: { ...bill.header, title: "Jantar" } });
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "stale_version" });
    expect(await shown()).toEqual({ payments: [[guestId, 8000]], part: 8000, owes: 0 });
  });

  it("doesn't take the same bill saved on another phone, with another refund, for its own", async () => {
    const { ana, anaActor, bill, groupId, guestId, lower, lowerTheBill, shown } = await guestWhoPaid();
    host.onCorrection = async () => {
      const [{ id }] = paymentsOf(await anaActor.sync(groupId));
      await anaActor.voidSettlement({ groupId, settlementId: id });
      await anaActor.recordSettlement(payment(groupId, guestId, ana.id, 2000));
      await anaActor.editExpense({ ...lower, expenseId: bill.expenseId, expectedVersionNo: 1 });
      return "arrives";
    };
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "stale_version" });
    await loadGroup(groupId);
    await expect(lowerTheBill()).rejects.toMatchObject({ code: "stale_version" });
    expect(await shown()).toEqual({ payments: [[guestId, 2000]], part: 3000, owes: 1000 });
  });

  it("gives nothing back for a bill that another phone saved meanwhile, even when the refund would be the same", async () => {
    const [ana, bia] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
    const [anaActor, biaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bia)]);
    const guestId = crypto.randomUUID();
    const people = [ana.id, bia.id, { guestId, displayName: "João" }];
    const bill = splitExpense(groupId, people, [0, 0, 10_000]);
    await anaActor.createExpense(bill);
    for (const actor of [anaActor, biaActor]) {
      await actor.recordSettlement(payment(groupId, guestId, actor.userId, 5000));
    }
    await openApp(anaActor, groupId);
    const changed = { expenseId: bill.expenseId, shares: new Map([[guestId, 2000]]) };
    const agreed = agreedCorrections(
      guestRefunds(useAppStore.getState().groups[groupId], ana.id, changed),
      ana.id,
      changed,
    );
    const higher = splitExpense(groupId, people, [0, 0, 11_000]);
    await biaActor.editExpense({ ...higher, expenseId: bill.expenseId, expectedVersionNo: 1 });

    const correct = (versionNo: number) => correctPayments(groupId, agreed, { expenseId: bill.expenseId, versionNo });
    await expect(correct(1)).resolves.toBe("bill_changed");
    expect(paymentsOf(await anaActor.sync(groupId)).map(({ amountCents }) => amountCents)).toEqual([5000, 5000]);
    await expect(correct(2)).resolves.toBe("corrected");
    expect(paymentsOf(await anaActor.sync(groupId)).map(({ amountCents }) => amountCents)).toEqual([5000]);
  });

  it.each([
    ["one after the other", false],
    ["both confirming at the same time", true],
  ])(
    "is shared by two people who received the money, %s, and never gives back more than it takes",
    async (_name, atOnce) => {
      const [ana, bia] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
      const [anaActor, biaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bia)]);
      const guestId = crypto.randomUUID();
      const people = [ana.id, bia.id, { guestId, displayName: "João" }];
      const bill = splitExpense(groupId, people, [0, 0, 10_000]);
      await anaActor.createExpense(bill);
      for (const actor of [anaActor, biaActor]) {
        await actor.recordSettlement(payment(groupId, guestId, actor.userId, 5000));
      }
      const changed = { expenseId: bill.expenseId, shares: new Map([[guestId, 2000]]) };
      const refundsFor = (viewerId: string) => guestRefunds(useAppStore.getState().groups[groupId], viewerId, changed);

      await openApp(anaActor, groupId);
      const anasPart = refundsFor(ana.id);
      expect(anasPart).toMatchObject([
        {
          refundCents: 8000,
          returns: [
            { receiverId: ana.id, cents: 5000 },
            { receiverId: bia.id, cents: 3000 },
          ],
        },
      ]);
      if (atOnce) {
        // Bia read the same numbers on her phone, where she gives back all of hers and Ana the rest.
        await openApp(biaActor, groupId);
        const biasFirst = refundsFor(bia.id);
        expect(biasFirst).toMatchObject([{ returns: [{ receiverId: bia.id, cents: 5000 }, { cents: 3000 }] }]);
        const [anas] = paymentsOf(await anaActor.sync(groupId)).filter(({ toUserId }) => toUserId === ana.id);
        host.onCorrection = async () => {
          await anaActor.voidSettlement({ groupId, settlementId: anas.id });
          return "arrives";
        };
        await expect(correctPayments(groupId, agreedCorrections(biasFirst, bia.id, changed))).rejects.toMatchObject({
          code: "refund_changed",
        });
        expect(paymentsOf(await biaActor.sync(groupId))).toMatchObject([{ toUserId: bia.id, amountCents: 5000 }]);
      } else {
        await correctPayments(groupId, agreedCorrections(anasPart, ana.id, changed));
        expect(refundsFor(ana.id)).toMatchObject([
          { correction: null, returns: [{ receiverId: bia.id, cents: 3000 }] },
        ]);
      }

      await openApp(biaActor, groupId);
      const biasPart = refundsFor(bia.id);
      expect(biasPart).toMatchObject([{ refundCents: 3000, returns: [{ receiverId: bia.id, cents: 3000 }] }]);
      const lower = splitExpense(groupId, people, [0, 0, 2000]);
      await editExpense(
        newEditIntent({
          groupId,
          expenseId: bill.expenseId,
          expectedVersionNo: 1,
          header: lower.header,
          payload: lower.payload,
          corrections: agreedCorrections(biasPart, bia.id, changed),
        }),
      );
      for (const actor of [anaActor, biaActor]) {
        const state = await actor.sync(groupId);
        expect(paymentsOf(state)).toMatchObject([{ fromId: guestId, toUserId: bia.id, amountCents: 2000 }]);
        const nets = new Map(balancesOf(state).map(({ participantId, netCents }) => [participantId, netCents]));
        expect(nets).toEqual(
          new Map([
            [ana.id, 2000],
            [bia.id, -2000],
          ]),
        );
      }
    },
  );

  it("keeps a payment that is larger than what its receiver alone is owed", async () => {
    const [ana, bia] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
    const [anaActor, biaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bia)]);
    const guestId = crypto.randomUUID();
    const joao = { guestId, displayName: "João" };
    await anaActor.createExpense(splitExpense(groupId, [ana.id, joao], [0, 9000]));
    const bias = splitExpense(groupId, [bia.id, joao], [0, 1000]);
    await biaActor.createExpense(bias);
    const paid = payment(groupId, guestId, bia.id, 5000);
    await biaActor.recordSettlement(paid);

    await openApp(biaActor, groupId);
    const changes = [{ paymentId: paid.settlementId, keptCents: 3000 }];
    await correctPayments(groupId, { changes, shown: "João R$ 20,00", holdOn: () => true });
    expect(paymentsOf(await anaActor.sync(groupId))).toMatchObject([{ toUserId: bia.id, amountCents: 3000 }]);
  });
});

import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConversation } from "@/conversations/application/load-conversation";
import { deleteExpense, editExpense } from "@/expenses/application/save-expense";
import { newDeleteIntent, newEditIntent } from "@/ledger/application/write-intent";
import { balancesOf } from "@/ledger/domain/group-balances";
import { paymentsOf } from "@/ledger/domain/ledger-views";
import { isRefundBill } from "@/ledger/domain/refund-bill";
import { agreedCorrections, guestRefunds } from "@/settlements/domain/guest-refund";
import { getSupabase } from "@/shared/backend/rpc";
import { useAppStore } from "@/store/app-store";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import { browserSession } from "@/test/e2ee-browser";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { guestPays, openApp } from "@/test/hooked-browser-app";
import { host } from "@/test/hooked-browser";

vi.mock("@supabase/ssr", async () => {
  const { hookedBrowserClient } = await import("@/test/hooked-browser");
  return { createBrowserClient: hookedBrowserClient };
});

const REFUND_TITLE = "Devolução pra João";

/** In these trips everybody ends even, so the dialog says nobody will owe. */
const NO_DEBTS = { shown: [], on: () => [] };

/**
 * On Ana's bill of R$ 100,00 João owes R$ 80,00. On Bia's he owes R$ 20,00 and Ana R$ 30,00. João, a guest, paid
 * R$ 50,00 to each of them, so everybody is even. Ana is about to delete her bill, or to take João off it.
 */
async function everybodyEven() {
  const [ana, bia, joao] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
  const [anaActor, biaActor, joaoActor] = await Promise.all([ana, bia, joao].map((user) => createE2eeActor(user)));
  const guestId = crypto.randomUUID();
  const guest = { guestId, displayName: "João" };
  const bill = splitExpense(groupId, [ana.id, guest], [2000, 8000]);
  await anaActor.createExpense(bill);
  await biaActor.createExpense(splitExpense(groupId, [bia.id, ana.id, guest], [0, 3000, 2000]));
  for (const actor of [anaActor, biaActor]) {
    await actor.recordSettlement(guestPays(groupId, guestId, actor.userId, 5000));
  }
  const claim = await prepareActorClaim(anaActor, {
    groupId,
    guestId,
    versionNo: 1,
    epoch: 1,
    preview: { displayName: "João", expenseTitle: "Almoço", shareCents: 8000 },
  });
  const link = await claim.send();
  await openApp(anaActor, groupId);
  // A key rotation, which somebody leaving calls for, asks the signed-in session who this is.
  host.client = await browserSession(ana);
  await loadConversation(groupId);

  const askAbout = (shares: ReadonlyMap<string, number>) => {
    const changed = { expenseId: bill.expenseId, shares };
    const refunds = guestRefunds(useAppStore.getState().groups[groupId], ana.id, changed);
    return agreedCorrections(refunds, ana.id, changed, NO_DEBTS);
  };
  const deletion = newDeleteIntent({ groupId, expenseId: bill.expenseId, corrections: askAbout(new Map()) });
  const without = splitExpense(groupId, [ana.id, guest], [2000, 0]);
  const edit = newEditIntent({
    groupId,
    expenseId: bill.expenseId,
    expectedVersionNo: 1,
    header: without.header,
    payload: without.payload,
    corrections: askAbout(new Map([[guestId, 0]])),
  });
  /** What a device makes of the group: everybody's balance, what is still paid and the bills of money given back. */
  const shownTo = async (actor: E2eeActor) => {
    const state = await actor.sync(groupId);
    return {
      balances: balancesOf(state)
        .map(({ netCents }) => netCents)
        .filter((cents) => cents !== 0),
      payments: paymentsOf(state).map(({ toUserId, amountCents }) => [toUserId, amountCents]),
      refundBills: [...state.expenses.keys()].filter(isRefundBill).length,
    };
  };
  const settled = { balances: [], payments: [[bia.id, 5000]], refundBills: 1 };
  return {
    ana,
    bia,
    groupId,
    guestId,
    anaActor,
    biaActor,
    joaoActor,
    settled,
    shownTo,
    claimGuest: () => joaoActor.claimGuest({ token: link.token, linkKey: link.linkKey }),
    deleteTheBill: () => deleteExpense(deletion),
    takeJoaoOff: () => editExpense(edit),
  };
}

/** What the app sent with a refund bill, one entry per request. */
function refundRequests(sent: { mock: { calls: unknown[][] } }): unknown[] {
  return sent.mock.calls.filter(([name]) => name === "append_refunded_expense_version").map(([, args]) => args);
}

const titlesInStore = (groupId: string) =>
  useAppStore.getState().groups[groupId].recentExpenses.map(({ title }) => title);

beforeEach(() => {
  host.offline = false;
  host.onWrite = null;
  vi.restoreAllMocks();
});

describe.skipIf(!isIntegrationTestReady)("giving a guest the whole refund in one write", () => {
  it.each(["deleteTheBill", "takeJoaoOff"] as const)(
    "leaves all three devices at zero with %s, and shows the refund bill in the group and the chat",
    async (change) => {
      const trip = await everybodyEven();
      const { groupId } = trip;
      let shownBeforeSending: string[] = [];
      host.onWrite = async () => {
        await vi.waitFor(() => expect(titlesInStore(groupId)).toContain(REFUND_TITLE));
        shownBeforeSending = titlesInStore(groupId);
        return "arrives";
      };

      await trip[change]();

      expect(shownBeforeSending).toContain(REFUND_TITLE);
      await vi.waitFor(() => {
        expect(titlesInStore(groupId)).toContain(REFUND_TITLE);
        expect(useAppStore.getState().conversations[groupId].events).toEqual(
          expect.arrayContaining([expect.objectContaining({ kind: "expense_created", expenseTitle: REFUND_TITLE })]),
        );
      });
      await trip.claimGuest();
      for (const actor of [trip.anaActor, trip.biaActor, trip.joaoActor]) {
        expect(await trip.shownTo(actor)).toEqual(trip.settled);
      }
    },
  );

  it.each(["deleteTheBill", "takeJoaoOff"] as const)(
    "sends the same bytes again when the request is lost with %s",
    async (change) => {
      const trip = await everybodyEven();
      const sent = vi.spyOn(getSupabase(), "rpc");
      host.onWrite = async () => "request is lost";

      await expect(trip[change]()).rejects.toMatchObject({ code: "network" });
      expect(await trip.shownTo(trip.anaActor)).toMatchObject({ refundBills: 0 });
      await trip[change]();

      const [first, second, ...more] = refundRequests(sent);
      expect(second).toEqual(first);
      expect(more).toEqual([]);
      await trip.claimGuest();
      for (const actor of [trip.anaActor, trip.biaActor, trip.joaoActor]) {
        expect(await trip.shownTo(actor)).toEqual(trip.settled);
      }
    },
  );

  it.each(["deleteTheBill", "takeJoaoOff"] as const)(
    "writes it once when the answer is lost with %s",
    async (change) => {
      const trip = await everybodyEven();
      const sent = vi.spyOn(getSupabase(), "rpc");
      host.onWrite = async () => "answer is lost";

      await expect(trip[change]()).rejects.toMatchObject({ code: "network" });
      await trip[change]();

      expect(refundRequests(sent)).toHaveLength(1);
      await trip.claimGuest();
      for (const actor of [trip.anaActor, trip.biaActor, trip.joaoActor]) {
        expect(await trip.shownTo(actor)).toEqual(trip.settled);
      }
    },
  );

  it("does not wait for somebody who received from the guest and left the group", async () => {
    const trip = await everybodyEven();
    const left = await trip.biaActor.client.rpc("leave_group", { p_group_id: trip.groupId });
    expect(left.error).toBeNull();

    await trip.deleteTheBill();

    // Bia no longer reads the group, and the leave ended João's claim link.
    expect(await trip.shownTo(trip.anaActor)).toEqual(trip.settled);
  });

  it("prepares everything again when a bill lands in between, and goes through", async () => {
    const trip = await everybodyEven();
    const sent = vi.spyOn(getSupabase(), "rpc");
    host.onWrite = async () => {
      await trip.anaActor.createExpense(splitExpense(trip.groupId, [trip.ana.id], [900]));
      return "arrives";
    };

    await trip.deleteTheBill();

    const [first, second, ...more] = refundRequests(sent);
    expect(second).not.toEqual(first);
    expect(more).toEqual([]);
    await trip.claimGuest();
    for (const actor of [trip.anaActor, trip.biaActor, trip.joaoActor]) {
      expect(await trip.shownTo(actor)).toEqual(trip.settled);
    }
  });
});

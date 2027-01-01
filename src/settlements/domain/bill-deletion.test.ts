import { describe, expect, it } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import { balance, namedMember, snapshot } from "@/test/store-fixtures";
import { billDeletion } from "./bill-deletion";

const marina = namedMember("marina", "accepted", "Marina Prado");
const bia = namedMember("bia", "accepted", "Bia Ferraz");
const caio = namedMember("caio", "accepted", "Caio Nunes");

function payment(
  id: string,
  fromId: string,
  toUserId: string,
  amountCents: number,
  expenseId: string | null,
): PaymentRecord {
  return { id, expenseId, fromId, toUserId, amountCents, createdAt: "2026-12-20T10:00:00Z" };
}

/** Bia paid R$ 90 for the three of them. */
const biaPaid = [balance("bia", 6000), balance("caio", -3000), balance("marina", -3000)];

function group(overrides: Partial<GroupSnapshot>): GroupSnapshot {
  return snapshot("g1", {
    members: [marina, bia, caio],
    payments: [],
    expenseBalances: { teste: biaPaid },
    ...overrides,
  });
}

function paymentsOf(shown: GroupSnapshot, viewerId: string) {
  return billDeletion(shown, "teste", viewerId)?.payments;
}

function blockOf(shown: GroupSnapshot) {
  return billDeletion(shown, "teste", "bia")?.block;
}

function owedAfter(shown: GroupSnapshot, expenseId = "teste"): [from: string, to: string, cents: number][] | undefined {
  return billDeletion(shown, expenseId, "marina")?.debtsAfter.map(({ from, to, amountCents }) => [
    from.id,
    to.id,
    amountCents,
  ]);
}

/** Caio left the group, and the snapshot still knows him from what he took part in. */
const caioLeft = { members: [marina, bia], formerMembers: [caio.user], departedMembers: [caio.user] };

describe("the payments to undo", () => {
  it("lists the payments recorded from the bill, and only the payer or the receiver can undo one", () => {
    const shown = group({
      payments: [
        payment("p1", "marina", "bia", 3000, "teste"),
        payment("p2", "caio", "bia", 3000, "teste"),
        payment("p3", "marina", "bia", 1500, "mercado"),
        payment("p4", "marina", "bia", 2000, null),
      ],
    });

    expect(paymentsOf(shown, "marina")).toEqual([
      {
        id: "p1",
        expenseId: "teste",
        payer: { id: "marina", name: "Marina Prado", avatarUrl: null, isBot: false, isGuest: false },
        receiver: { id: "bia", name: "Bia Ferraz", avatarUrl: null, isBot: false, isGuest: false },
        amountCents: 3000,
        createdAt: "2026-12-20T10:00:00Z",
        canUndo: true,
        state: "counted",
      },
      expect.objectContaining({ id: "p2", canUndo: false, state: "counted" }),
    ]);
    expect(paymentsOf(shown, "bia")?.map(({ canUndo }) => canUndo)).toEqual([true, true]);
  });

  it("still lists a payment whose undo has no answer yet", () => {
    const shown = group({
      payments: [payment("p1", "marina", "bia", 3000, "teste")],
      undoingPayments: [payment("p2", "caio", "bia", 3000, "teste"), payment("p3", "caio", "bia", 1500, "mercado")],
    });

    expect(paymentsOf(shown, "caio")).toEqual([
      expect.objectContaining({ id: "p1", state: "counted" }),
      expect.objectContaining({ id: "p2", state: "undoing" }),
    ]);
  });

  it("says nothing while the group's payments are not known", () => {
    expect(billDeletion(undefined, "teste", "marina")).toBeNull();
    expect(billDeletion(group({ payments: undefined }), "teste", "marina")).toBeNull();
  });
});

describe("a deletion the ledger would refuse", () => {
  it("is not there for a bill between people still in the group", () => {
    expect(blockOf(group({ balances: biaPaid }))).toBeNull();
  });

  it("names whether the viewer is out of the bill or did not open its room", () => {
    expect(blockOf(group({ editRefusals: { teste: "assignment_room_editor" } }))).toEqual({ kind: "room" });
    expect(blockOf(group({ editRefusals: { teste: "editor_not_allowed" } }))).toEqual({ kind: "outsider" });
    expect(blockOf(group({ editRefusals: { mercado: "editor_not_allowed" } }))).toBeNull();
  });

  it("names whoever left with a payment of the bill, because it cannot be undone anymore", () => {
    const payments = [payment("p1", "marina", "bia", 3000, "teste"), payment("p2", "caio", "bia", 3000, "teste")];
    expect(blockOf(group({ ...caioLeft, payments }))).toEqual({
      kind: "departed",
      person: expect.objectContaining({ id: "caio" }),
    });
  });

  it("names whoever left and would end with an open balance", () => {
    expect(blockOf(group({ ...caioLeft, balances: [balance("bia", 3000), balance("marina", -3000)] }))).toEqual({
      kind: "departed",
      person: expect.objectContaining({ id: "caio" }),
    });
  });

  it("is not there when the deletion settles whoever left", () => {
    expect(blockOf(group({ ...caioLeft, balances: biaPaid }))).toBeNull();
  });
});

describe("a guest who paid their part of the bill", () => {
  const joao = { id: "joao", displayName: "João", expenseId: "teste", billCount: 2 };
  const guestRow = (netCents: number) => ({ kind: "guest" as const, participantId: "joao", netCents });
  /** An id with the mark of a record of money given back. */
  const REFUND_BILL = "30000000-0000-8000-8000-000000000001";
  /** Bia paid R$ 90 for her, Marina and João. Caio paid another bill, with R$ 10 for Marina and R$ 20 for João. */
  const paidBoth = (receiverId: "bia" | "caio") => {
    const received = (id: string) => (id === receiverId ? 5000 : 0);
    return group({
      guests: [joao],
      balances: [
        balance("bia", 6000 - received("bia")),
        balance("marina", -4000),
        balance("caio", 3000 - received("caio")),
      ],
      expenseBalances: { teste: [balance("bia", 6000), balance("marina", -3000), guestRow(-3000)] },
      payments: [payment("p1", "joao", receiverId, 5000, null)],
    });
  };

  it("gets the difference back, and whoever received it owes only what stays with them", () => {
    const deletion = billDeletion(paidBoth("bia"), "teste", "bia");
    expect(deletion).toMatchObject({
      block: null,
      refunds: [
        { guestId: "joao", paidCents: 5000, refundCents: 3000, correction: { paymentIds: ["p1"], keptCents: 2000 } },
      ],
      debtsAfter: [{ from: { id: "bia" }, to: { id: "caio" }, amountCents: 2000 }],
    });
  });

  it("gets it all from the viewer, even when somebody else received the money", () => {
    // Bia paid the bill, so what she gives back only lowers what the others already owe her.
    expect(billDeletion(paidBoth("caio"), "teste", "bia")).toMatchObject({
      block: null,
      refunds: [{ refundCents: 3000, correction: null, beyondReceivedCents: 3000 }],
      debtsAfter: [],
    });
  });

  it("leaves nobody owing once one of two receivers gives the whole refund", () => {
    const ana = namedMember("ana", "accepted", "Ana Prado");
    // Ana's bill has R$ 80,00 for João and Bia's has R$ 20,00 for him and R$ 30,00 for Ana. He paid each R$ 50,00.
    const shown = group({
      members: [ana, bia],
      guests: [joao],
      balances: [],
      expenseBalances: { teste: [balance("ana", 8000), guestRow(-8000)] },
      payments: [payment("p1", "joao", "ana", 5000, null), payment("p2", "joao", "bia", 5000, null)],
    });
    expect(billDeletion(shown, "teste", "ana")).toMatchObject({
      block: null,
      refunds: [{ refundCents: 8000, beyondReceivedCents: 3000 }],
      debtsAfter: [],
    });
  });

  it("is owed to the viewer by whoever received everything", () => {
    const shown = group({
      guests: [joao],
      balances: [],
      expenseBalances: { teste: [balance("caio", 8000), guestRow(-8000)] },
      payments: [payment("p1", "joao", "caio", 8000, null)],
    });
    expect(owedAfter(shown)).toEqual([["caio", "marina", 8000]]);
  });

  /** A record of money given back to João, who has paid nothing of it back since. */
  const givenBack = (overrides: Partial<GroupSnapshot>) =>
    group({
      guests: [joao],
      balances: [],
      expenseBalances: { [REFUND_BILL]: [balance("bia", 3000), guestRow(-3000)] },
      payments: [payment("p1", "joao", "caio", 3000, null)],
      ...overrides,
    });

  it("keeps a record of money given back while deleting it would leave the guest owed again", () => {
    expect(billDeletion(givenBack({}), REFUND_BILL, "bia")?.block).toEqual({
      kind: "refund",
      guest: expect.objectContaining({ id: "joao" }),
    });
  });

  it("lets it go when the viewer received enough to give it back by correcting their own payment", () => {
    const received = givenBack({ payments: [payment("p1", "joao", "bia", 3000, null)] });
    expect(billDeletion(received, REFUND_BILL, "bia")?.block).toBeNull();
  });

  it("lets it go while the guest still owes at least that much", () => {
    const owing = givenBack({ balances: [guestRow(-3000), balance("bia", 3000)], payments: [] });
    expect(billDeletion(owing, REFUND_BILL, "bia")?.block).toBeNull();
  });
});

describe("the debts after the deletion", () => {
  it("leaves nobody owing when no payment was made", () => {
    expect(owedAfter(group({ balances: biaPaid }))).toEqual([]);
  });

  it("leaves nobody owing when every payment is recorded from the bill, because they are undone first", () => {
    const payments = [payment("p1", "marina", "bia", 3000, "teste"), payment("p2", "caio", "bia", 3000, "teste")];
    expect(owedAfter(group({ balances: [], payments }))).toEqual([]);
  });

  it("turns payments that did not record their bill into debts of the person who received them", () => {
    const payments = [payment("p1", "marina", "bia", 3000, null), payment("p2", "caio", "bia", 3000, "teste")];
    expect(owedAfter(group({ balances: [], payments }))).toEqual([["bia", "marina", 3000]]);
  });

  it("gives the total of a debt the bill was holding down", () => {
    const balances = [balance("bia", -2000), balance("marina", 5000), balance("caio", -3000)];
    expect(owedAfter(group({ balances }))).toEqual([["bia", "marina", 8000]]);
  });

  it("lists everything that whoever ends worse off will owe", () => {
    const shown = group({
      balances: [balance("marina", -6000), balance("bia", 6000)],
      expenseBalances: { teste: [balance("marina", 2000), balance("bia", 3000), balance("caio", -5000)] },
    });
    expect(owedAfter(shown)).toEqual([
      ["marina", "caio", 5000],
      ["marina", "bia", 3000],
    ]);
  });

  it("leaves out a debt that only changes hands between other people", () => {
    const dora = namedMember("dora", "accepted", "Dora Lima");
    const edu = namedMember("edu", "accepted", "Edu Reis");
    const shown = group({
      members: [marina, bia, caio, dora, edu],
      balances: [balance("bia", 1000), balance("caio", 500), balance("dora", -1000), balance("edu", -500)],
      expenseBalances: { teste: [balance("bia", 600), balance("caio", -600)] },
    });
    expect(owedAfter(shown)).toEqual([]);
  });

  it("names a debt to the viewer that only changes hands, although nobody ends worse off", () => {
    // The R$ 30,00 Dani owes Caio go to Marina, who paid nothing of Caio's bill.
    const dani = namedMember("dani", "accepted", "Dani Lima");
    const shown = group({
      members: [marina, dani, caio],
      balances: [balance("caio", 6000), balance("marina", -3000), balance("dani", -3000)],
      expenseBalances: { teste: [balance("caio", 6000), balance("marina", -6000)] },
    });
    expect(owedAfter(shown)).toEqual([["dani", "marina", 3000]]);
  });

  it("is empty for a bill the group no longer counts", () => {
    expect(owedAfter(group({ balances: biaPaid }), "excluida")).toEqual([]);
  });
});

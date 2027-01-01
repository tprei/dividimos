import { describe, expect, it } from "vitest";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { balance, namedMember, snapshot } from "@/test/store-fixtures";
import { debtsToViewerAfter } from "./debts-after";

const members = [
  namedMember("ana", "accepted", "Ana Prado"),
  namedMember("bia", "accepted", "Bia Ferraz"),
  namedMember("caio", "accepted", "Caio Nunes"),
  namedMember("dani", "accepted", "Dani Lima"),
];
const guests = [
  { id: "joao", displayName: "João", expenseId: "boat", billCount: 1 },
  { id: "lu", displayName: "Lu", expenseId: "boat", billCount: 1 },
];
const guestRow = (participantId: string, netCents: number): BalanceRow => ({ kind: "guest", participantId, netCents });
const refundOfJoao = (refundCents: number): GuestRefund => ({
  guestId: "joao",
  paidCents: refundCents,
  refundCents,
  returns: [],
  correction: null,
  beyondReceivedCents: refundCents,
});

function owed(
  balances: BalanceRow[],
  bill: BalanceRow[],
  payload: Pick<ExpensePayload, "participants" | "shares" | "payers">,
  refundCents: number,
) {
  const group = snapshot("g1", { members, guests, balances, expenseBalances: { boat: bill } });
  return debtsToViewerAfter(group, "ana", { expenseId: "boat", payload }, [refundOfJoao(refundCents)]).map(
    ({ from, to, amountCents }) => [from.id, to.id, amountCents],
  );
}

describe("who will owe the viewer once a bill is saved", () => {
  it("is whoever received what the viewer now gives back, and not a debt that stays as it was", () => {
    // Caio paid the R$ 80,00 of João, who paid him back, and Ana lowers it to R$ 30,00. Dani already owed Ana.
    const debts = owed(
      [balance("ana", 1000), balance("dani", -1000)],
      [balance("caio", 8000), guestRow("joao", -8000)],
      {
        participants: [
          { kind: "user", userId: "caio" },
          { kind: "guest", guestId: "joao", displayName: "João" },
        ],
        shares: [0, 3000],
        payers: [{ participantIndex: 0, amountCents: 3000 }],
      },
      5000,
    );
    expect(debts).toEqual([["caio", "ana", 5000]]);
  });

  it("names the guests who will owe too, one who joins in this edit by the name in the draft", () => {
    const debts = owed(
      [balance("ana", 5000), guestRow("lu", -5000)],
      [balance("ana", 10_000), guestRow("joao", -5000), guestRow("lu", -5000)],
      {
        participants: [
          { kind: "user", userId: "ana" },
          { kind: "guest", guestId: "joao", displayName: "João" },
          { kind: "guest", guestId: "lu", displayName: "Lu" },
          { kind: "user", userId: "bia" },
          { kind: "guest", guestId: null, displayName: "Bento" },
        ],
        shares: [0, 2000, 6000, 1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 10_000 }],
      },
      3000,
    );
    expect(debts).toEqual([
      ["lu", "ana", 6000],
      ["bia", "ana", 1000],
      ["new-guest-4", "ana", 1000],
    ]);
  });

  it("calls a guest this edit adds by their name", () => {
    const group = snapshot("g1", { members, balances: [], expenseBalances: { boat: [] } });
    const payload: Pick<ExpensePayload, "participants" | "shares" | "payers"> = {
      participants: [
        { kind: "user", userId: "ana" },
        { kind: "guest", guestId: null, displayName: "Bento" },
      ],
      shares: [0, 1000],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
    };

    const debts = debtsToViewerAfter(group, "ana", { expenseId: "boat", payload }, []);

    expect(debts.map(({ from }) => [from.name, from.isGuest])).toEqual([["Bento", true]]);
  });
});

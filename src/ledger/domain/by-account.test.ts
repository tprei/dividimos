import { describe, expect, it } from "vitest";
import { assignmentsByAccount, moneyByAccount } from "./by-account";
import type { MoneyV1 } from "./facts";

const [ANA, BIA, CAIO] = ["ana", "bia", "caio"];
const [ZE, LU] = ["guest-ze", "guest-lu"];

const user = (userId: string) => ({ kind: "user" as const, userId });
const guest = (guestId: string) => ({ kind: "guest" as const, guestId, displayName: guestId });

const bill = (participants: MoneyV1["participants"], shares: number[], payers: MoneyV1["payers"]): MoneyV1 => ({
  v: 1,
  expenseType: "single_amount",
  totalCents: 1000,
  participants,
  shares,
  payers,
  assignmentRoomId: null,
});

describe("a bill by account", () => {
  it("lists whoever claimed a guest in the guest's place, and leaves the others as recorded", () => {
    const recorded = bill(
      [user(ANA), guest(ZE), guest(LU), user(BIA)],
      [400, 300, 200, 100],
      [{ participantIndex: 3, amountCents: 1000 }],
    );

    expect(moneyByAccount(new Map([[ZE, CAIO]]), recorded)).toEqual({
      money: { ...recorded, participants: [user(ANA), user(CAIO), guest(LU), user(BIA)] },
      placeOf: [0, 1, 2, 3],
    });
  });

  it("joins the two places of somebody a version lists both ways, with what they paid and had", () => {
    const recorded = bill(
      [user(ANA), guest(ZE), user(BIA), user(CAIO)],
      [400, 300, 200, 100],
      [
        { participantIndex: 0, amountCents: 250 },
        { participantIndex: 3, amountCents: 750 },
      ],
    );
    const { money, placeOf } = moneyByAccount(new Map([[ZE, CAIO]]), recorded);

    expect(money).toMatchObject({
      participants: [user(ANA), user(CAIO), user(BIA)],
      shares: [400, 400, 200],
      payers: [
        { participantIndex: 0, amountCents: 250 },
        { participantIndex: 1, amountCents: 750 },
      ],
    });
    expect(
      assignmentsByAccount(
        [
          { itemIndex: 0, participantIndex: 1, amountCents: 300 },
          { itemIndex: 0, participantIndex: 2, amountCents: 200 },
          { itemIndex: 0, participantIndex: 3, amountCents: 100 },
          { itemIndex: 1, participantIndex: 3, amountCents: 50 },
        ],
        placeOf,
      ),
    ).toEqual([
      { itemIndex: 0, participantIndex: 1, amountCents: 400 },
      { itemIndex: 0, participantIndex: 2, amountCents: 200 },
      { itemIndex: 1, participantIndex: 1, amountCents: 50 },
    ]);
  });
});

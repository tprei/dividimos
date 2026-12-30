import { describe, expect, it } from "vitest";
import { emptyDraft, type DraftSplit } from "@/expenses/domain/expense-draft";
import { me, namedMember } from "@/test/store-fixtures";
import { guestCountedTwice, handOverGuestPlace } from "./claimed-guest";

const rute = namedMember("user-rute", "accepted", "Rute Sales").user;
const miguinho = { id: "guest-miguinho", name: "Miguinho", remoteId: "guest-miguinho" };

describe("a guest counted twice", () => {
  const bill = { userIds: [me.id, rute.id], guestIds: ["guest-zuleica", miguinho.id] };

  it("is the one claimed by somebody whose account was added in this edit", () => {
    expect(guestCountedTwice(bill, [me.id], new Map([[miguinho.id, rute.id]]))).toBe(miguinho.id);
  });

  it("is nobody while the guest has no account or belongs to somebody outside the bill", () => {
    expect(guestCountedTwice(bill, [me.id], new Map())).toBeUndefined();
    expect(guestCountedTwice(bill, [me.id], new Map([[miguinho.id, "user-davi"]]))).toBeUndefined();
  });

  it("is not the second guest of somebody whose account took the place of the first", () => {
    const claims = new Map([
      ["guest-rutinha", rute.id],
      [miguinho.id, rute.id],
    ]);
    expect(guestCountedTwice(bill, [me.id], claims)).toBeUndefined();
  });

  it("is not a part the recorded bill already had beside the account", () => {
    expect(guestCountedTwice(bill, [me.id, rute.id], new Map([[miguinho.id, rute.id]]))).toBeUndefined();
  });
});

describe("handing over a guest's place", () => {
  it("counts them once when the parts are even, whatever the control shows", () => {
    const third = (userId: string, value: number, computedAmountCents: number): DraftSplit => ({
      userId,
      splitType: "percentage",
      value,
      computedAmountCents,
    });
    const change = handOverGuestPlace(
      {
        ...emptyDraft(),
        totalAmountInput: 6_450,
        participants: [me, rute],
        guests: [miguinho],
        billSplits: [third(me.id, 33.34, 2_151), third(rute.id, 33.33, 2_150), third(miguinho.id, 33.33, 2_149)],
      },
      miguinho.id,
      rute,
    );

    expect(change.billSplits?.map(({ userId, computedAmountCents }) => [userId, computedAmountCents])).toEqual([
      [me.id, 3_225],
      [rute.id, 3_225],
    ]);
  });

  const percent = (userId: string, value: number, computedAmountCents: number): DraftSplit => ({
    userId,
    splitType: "percentage",
    value,
    computedAmountCents,
  });
  const claimedByRute = (totalAmountInput: number, billSplits: DraftSplit[]) =>
    handOverGuestPlace(
      {
        ...emptyDraft(),
        totalAmountInput,
        participants: [me, rute],
        guests: [miguinho],
        billSplits,
      },
      miguinho.id,
      rute,
    ).billSplits;

  it("keeps everybody else's share when the percentages differ by one point", () => {
    expect(
      claimedByRute(30_000, [percent(me.id, 33, 9_900), percent(miguinho.id, 33, 9_900), percent(rute.id, 34, 10_200)]),
    ).toEqual([percent(me.id, 33, 9_900), percent(rute.id, 67, 20_100)]);
  });

  it("keeps those percentages while the total is blank", () => {
    expect(claimedByRute(0, [percent(me.id, 33, 0), percent(miguinho.id, 33, 0), percent(rute.id, 34, 0)])).toEqual([
      percent(me.id, 33, 0),
      percent(rute.id, 67, 0),
    ]);
  });

  it("still divides evenly when only the leftover cent made one percentage bigger", () => {
    expect(
      claimedByRute(100, [percent(me.id, 34, 34), percent(miguinho.id, 33, 33), percent(rute.id, 33, 33)])?.map(
        ({ userId, computedAmountCents }) => [userId, computedAmountCents],
      ),
    ).toEqual([
      [me.id, 50],
      [rute.id, 50],
    ]);
  });

  const typed = (userId: string, cents: number): DraftSplit => ({
    userId,
    splitType: "fixed",
    value: cents,
    computedAmountCents: cents,
  });

  it("adds up amounts typed for both, so nobody else's amount moves", () => {
    const change = handOverGuestPlace(
      {
        ...emptyDraft(),
        totalAmountInput: 6_450,
        participants: [me, rute],
        guests: [miguinho],
        billSplits: [typed(me.id, 3_070), typed(rute.id, 730), typed(miguinho.id, 2_650)],
      },
      miguinho.id,
      rute,
    );

    expect(change.participants).toEqual([me, rute]);
    expect(change.guests).toEqual([]);
    expect(change.billSplits).toEqual([typed(me.id, 3_070), typed(rute.id, 3_380)]);
  });
});

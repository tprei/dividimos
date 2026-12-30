import { describe, expect, it } from "vitest";
import { unownedCents } from "@/rooms/domain/pick-rows";
import type { RoomFinalizationParticipant, RoomSnapshot } from "@/rooms/domain/room";
import { planRoomFinalize, projectRoomBill, type HostRoomView } from "@/rooms/domain/room-bill";
import { buildAssignmentDivision } from "@/rooms/domain/room-division";
import { explainParticipantTotal, projectRoomMoney } from "@/rooms/domain/room-preview";
import { fixtureClaim, fixtureItem, fixturePerson, fixtureRoom } from "@/test/room-domain-fixtures";

const slot = (n: number) => `9f1c3a2e-0000-4000-8000-00000000000${n}`;
const userOf = (n: number) => `7e100000-0000-4000-8000-00000000000${n}`;
const DISHES = [4500, 4500, 3999, 4999];

function delivery(input: { takers: readonly number[]; guest?: number } & Partial<RoomSnapshot>): RoomSnapshot {
  const { takers, guest, ...overrides } = input;
  return fixtureRoom({
    id: "9f1c3a2e-0000-4000-8000-0000000000ff",
    status: "closed",
    items: DISHES.map((cents, index) =>
      fixtureItem(`dish-${index}`, index, { unitPriceCents: cents, totalPriceCents: cents }),
    ),
    participants: DISHES.map((_, index) => fixturePerson(slot(index), index, { isGuest: index === guest })),
    claims: takers.map((index) => fixtureClaim(`dish-${index}`, slot(index))),
    selfParticipantId: slot(0),
    fixedFeeCents: 199,
    discountCents: 2500,
    totalCents: 15_697,
    ...overrides,
  });
}

function hostView(room: RoomSnapshot): HostRoomView {
  return { role: "host", room, groupTarget: { kind: "new", name: "Almoço" }, participantRefs: [] };
}

function moneyOf(room: RoomSnapshot) {
  const money = projectRoomMoney(room);
  if (!money.ok) throw new Error(`room does not divide: ${money.issue.code}`);
  return money.value;
}

function planOf(room: RoomSnapshot) {
  const routes: RoomFinalizationParticipant[] = room.participants.map(({ id, isGuest }, index) => ({
    roomParticipantId: id,
    userId: isGuest ? null : userOf(index),
  }));
  return planRoomFinalize(hostView(room), routes, [{ participantIndex: 0, amountCents: 15_697 }]);
}

describe("a room with a discount", () => {
  it("takes each person's part of it off what they pay, on the board and in the saved bill", () => {
    const room = delivery({ takers: [0, 1, 2, 3] });
    const money = moneyOf(room);
    const people = DISHES.map((_, index) => money.byParticipant[slot(index)]);

    expect(people.map(({ discountCents }) => discountCents)).toEqual([625, 625, 556, 694]);
    expect(people.map(({ fixedFeeCents }) => fixedFeeCents)).toEqual([50, 50, 50, 49]);
    expect(people.map(({ withFeeCents }) => withFeeCents)).toEqual([3925, 3925, 3493, 4354]);
    expect(money.totalCents).toBe(15_697);

    const plan = planOf(room);
    expect(plan.money).toMatchObject({ v: 1, totalCents: 15_697, shares: [3925, 3925, 3493, 4354] });
    expect(plan.content).toMatchObject({ v: 2, fixedFeeCents: 199, discountCents: 2500 });
    expect(plan.bill).toMatchObject({ totalCents: 15_697, discountCents: 2500 });
  });

  it("gives the leftover cents to accounts before guests on both", () => {
    const room = delivery({ takers: [0, 1, 2, 3], guest: 1 });
    const money = moneyOf(room);

    expect([0, 2, 3, 1].map((index) => money.byParticipant[slot(index)].withFeeCents)).toEqual([
      3925, 3493, 4355, 3924,
    ]);
    expect(planOf(room).money.shares).toEqual([3925, 3493, 4355, 3924]);
  });

  it("keeps the part of the dishes nobody took, and gives none to who took nothing", () => {
    const money = moneyOf(delivery({ status: "open", takers: [0, 1] }));

    expect(DISHES.map((_, index) => money.byParticipant[slot(index)].discountCents)).toEqual([625, 625, 0, 0]);
    expect(DISHES.map((_, index) => money.byParticipant[slot(index)].withFeeCents)).toEqual([3925, 3925, 50, 49]);
    expect(money.totalCents).toBe(15_697);
    expect(unownedCents(money)).toBe(7748);
  });

  it("explains it as the last thing taken off, only to who has a part of it", () => {
    const room = delivery({ status: "open", takers: [0, 1] });
    const money = moneyOf(room);

    expect(explainParticipantTotal(room, slot(0), money)).toEqual({
      operands: [
        { op: "start", label: "dish-0", cents: 4500 },
        { op: "add", label: "Taxas fixas", cents: 50 },
        { op: "subtract", label: "Desconto", cents: 625 },
      ],
      resultCents: 3925,
    });
    expect(explainParticipantTotal(room, slot(2), money).operands).toEqual([
      { op: "start", label: "Taxas fixas", cents: 50 },
    ]);
  });

  it("may cover every dish, and nothing more", () => {
    const covered = delivery({ takers: [0, 1, 2, 3], discountCents: 17_998, totalCents: 199 });
    expect(buildAssignmentDivision(hostView(covered))).toMatchObject({ ok: true, value: { shares: [50, 50, 50, 49] } });

    const over = delivery({ takers: [0, 1, 2, 3], discountCents: 17_999, totalCents: 198 });
    expect(buildAssignmentDivision(hostView(over))).toEqual({ ok: false, issue: { code: "discount_exceeds_items" } });
    expect(projectRoomMoney(over)).toEqual({ ok: false, issue: { code: "discount_exceeds_items" } });
  });

  it("stays on the finished room when the bill is edited later", () => {
    const { money, content } = planOf(delivery({ takers: [0, 1, 2, 3] }));
    const profiles = DISHES.map((_, index) => ({
      id: userOf(index),
      handle: `pessoa${index}`,
      name: `Pessoa ${index}`,
      avatarUrl: null,
      isBot: false,
    }));
    const edited = projectRoomBill({
      money,
      content: { ...content, title: "Almoço de sexta" },
      versionNo: 2,
      lifecycle: "active",
      profiles,
    });

    expect(edited.bill).toMatchObject({
      title: "Almoço de sexta",
      fixedFeeCents: 199,
      discountCents: 2500,
      shares: [3925, 3925, 3493, 4354],
    });
  });
});

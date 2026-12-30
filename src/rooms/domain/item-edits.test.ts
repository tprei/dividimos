import { describe, expect, it } from "vitest";
import { applyItemEdits, itemWrites, mergeItemEdit, type ItemEdit } from "@/rooms/domain/item-edits";
import type { RoomClaim, RoomItem, RoomView } from "@/rooms/domain/room";
import { fixtureClaim, fixtureItem, fixtureRoom, guestRoomView, hostRoomView } from "@/test/room-domain-fixtures";

const shared = fixtureItem("pizza", 0, { revision: 4 });
const perUnit = fixtureItem("chopp", 0, { revision: 4, quantityMilliunits: 3_000, splitMode: "per_unit" });
const members = (changes: Record<string, boolean>): ItemEdit => ({ kind: "members", changes });

function writes(
  as: (room: ReturnType<typeof fixtureRoom>) => RoomView,
  item: RoomItem,
  claims: RoomClaim[],
  edit: ItemEdit,
) {
  return itemWrites(as(fixtureRoom({ items: [item], claims })), item, edit);
}

describe("itemWrites", () => {
  it("sends one membership for a guest on a shared item", () => {
    expect(writes(guestRoomView, shared, [fixtureClaim("pizza", "ana")], members({ bia: true }))).toEqual([
      { kind: "member", participantId: "bia", member: true },
    ]);
  });

  it("claims the free ticks for a guest on a per unit item", () => {
    const claims = [fixtureClaim("chopp", "ana", 240_000)];
    expect(writes(guestRoomView, perUnit, claims, members({ bia: true }))).toEqual([
      { kind: "claim", participantId: "bia", ticks: 120_000, revision: 4 },
    ]);
  });

  it("turns a per unit item shared before the host changes who has it", () => {
    const claims = [fixtureClaim("chopp", "bia", 120_000)];
    expect(writes(hostRoomView, perUnit, claims, members({ caio: true }))).toEqual([
      { kind: "mode", mode: "shared", revision: 4 },
    ]);
  });

  it("divides an untaken shared item in one request", () => {
    expect(writes(hostRoomView, shared, [], members({ ana: true, bia: true, caio: true }))).toEqual([
      { kind: "leftovers", participantIds: ["ana", "bia", "caio"], revision: 4 },
    ]);
  });

  it("sends one membership per person who differs", () => {
    const claims = [fixtureClaim("pizza", "ana")];
    expect(writes(hostRoomView, shared, claims, members({ ana: false, bia: true, caio: false }))).toEqual([
      { kind: "member", participantId: "ana", member: false },
      { kind: "member", participantId: "bia", member: true },
    ]);
  });

  it("writes a host's step for several people together", () => {
    const claims = [fixtureClaim("chopp", "bia", 360_000)];
    expect(writes(hostRoomView, perUnit, claims, { kind: "units", steps: { ana: 120_000, bia: -120_000 } })).toEqual([
      {
        kind: "claims",
        revision: 4,
        shares: [
          { participantId: "ana", ticks: 120_000 },
          { participantId: "bia", ticks: 240_000 },
        ],
      },
    ]);
  });

  const uneven: ItemEdit = {
    kind: "split",
    revision: 4,
    shares: [
      { participantId: "ana", ticks: 90_000 },
      { participantId: "bia", ticks: 30_000 },
    ],
  };

  it("turns a shared item per unit before an uneven split", () => {
    const claims = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];
    expect(writes(hostRoomView, shared, claims, uneven)).toEqual([{ kind: "mode", mode: "per_unit", revision: 4 }]);
  });

  it("writes every changed share of a per unit item together, zero for who drops out", () => {
    const item = { ...shared, splitMode: "per_unit" as const };
    const claims = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "caio", 60_000)];
    expect(writes(hostRoomView, item, claims, uneven)).toEqual([
      {
        kind: "claims",
        revision: 4,
        shares: [
          { participantId: "ana", ticks: 90_000 },
          { participantId: "bia", ticks: 30_000 },
          { participantId: "caio", ticks: 0 },
        ],
      },
    ]);
  });

  it("levels an uneven item when the host asks for equal parts", () => {
    const item = { ...shared, splitMode: "per_unit" as const };
    const claims = [fixtureClaim("pizza", "ana", 90_000), fixtureClaim("pizza", "bia", 30_000)];
    expect(writes(hostRoomView, item, claims, members({}))).toEqual([{ kind: "mode", mode: "shared", revision: 4 }]);
  });

  it("makes an evenly held per unit item shared again so others can join", () => {
    const item = { ...shared, splitMode: "per_unit" as const };
    const claims = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];
    expect(writes(hostRoomView, item, claims, members({}))).toEqual([{ kind: "mode", mode: "shared", revision: 4 }]);
  });

  it("asks for nothing once the server matches", () => {
    const claims = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];
    expect(writes(hostRoomView, shared, claims, members({ bia: true }))).toEqual([]);
    expect(writes(guestRoomView, shared, claims, members({ bia: true }))).toEqual([]);
    expect(
      writes(hostRoomView, shared, claims, {
        kind: "split",
        revision: 1,
        shares: [
          { participantId: "ana", ticks: 60_000 },
          { participantId: "bia", ticks: 60_000 },
        ],
      }),
    ).toEqual([]);
  });
});

describe("applyItemEdits", () => {
  it("returns the same view when nothing is pending", () => {
    const view = hostRoomView(fixtureRoom({ items: [shared] }));
    expect(applyItemEdits(view, {})).toBe(view);
  });

  it("keeps two people's taps on one item", () => {
    const edit = mergeItemEdit(members({ ana: true }), members({ bia: true }));
    const view = applyItemEdits(hostRoomView(fixtureRoom({ items: [shared] })), { pizza: edit });
    expect(view.room.claims).toEqual([
      { itemId: "pizza", participantId: "ana", ticks: 60_000 },
      { itemId: "pizza", participantId: "bia", ticks: 60_000 },
    ]);
    expect(view.room.items[0].revision).toBe(4);
  });

  it("clears a guest's done mark with the edit", () => {
    const room = fixtureRoom({ items: [shared] });
    room.participants[1] = { ...room.participants[1], done: true };
    const view = applyItemEdits(guestRoomView(room), { pizza: members({ bia: true }) });
    expect(view.room.participants[1].done).toBe(false);
  });
});

describe("mergeItemEdit", () => {
  it("keeps the other parts when a unit step lands on a waiting split", () => {
    const split: ItemEdit = {
      kind: "split",
      revision: 2,
      shares: [
        { participantId: "ana", ticks: 240_000 },
        { participantId: "bia", ticks: 120_000 },
      ],
    };
    expect(mergeItemEdit(split, { kind: "units", steps: { ana: -120_000 } })).toEqual({
      kind: "split",
      revision: 2,
      shares: [
        { participantId: "ana", ticks: 120_000 },
        { participantId: "bia", ticks: 120_000 },
      ],
    });
  });

  const halfSplit: ItemEdit = {
    kind: "split",
    revision: 4,
    shares: [
      { participantId: "ana", ticks: 72_000 },
      { participantId: "bia", ticks: 48_000 },
    ],
  };
  const untouched = { item: shared, shares: [] };

  it("keeps a waiting split's people when the host goes back to equal parts or adds someone", () => {
    expect(mergeItemEdit(halfSplit, members({}), untouched)).toEqual({
      ...members({ ana: true, bia: true }),
      expected: 4,
    });
    expect(mergeItemEdit(halfSplit, members({ caio: true }), untouched)).toEqual({
      ...members({ ana: true, bia: true, caio: true }),
      expected: 4,
    });
  });

  it("keeps out who the waiting split dropped", () => {
    const server = { item: shared, shares: [{ participantId: "caio", ticks: 120_000 }] };
    expect(mergeItemEdit(halfSplit, members({}), server)).toEqual({
      ...members({ caio: false, ana: true, bia: true }),
      expected: 4,
    });
  });
});

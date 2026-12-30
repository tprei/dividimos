import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { previewRoomDivision } from "@/rooms/domain/room-bill";
import { ROOM_TICKS_PER_MILLIUNIT, ROOM_TICKS_PER_UNIT } from "./claim-ticks";
import { splitTicksEvenly } from "./claims";
import {
  explainParticipantTotal,
  projectRoomMoney,
} from "@/rooms/domain/room-preview";
import { roomLeftoverItems } from "./room-leftovers";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_CENTS, type ExpenseCents } from "@/shared/kernel/cents";
import {
  computeExpenseLineTotalCents,
  type ExpenseQuantity,
} from "@/shared/kernel/quantity";
import type {
  RoomFinalizationParticipant,
  RoomClaim,
  RoomItem,
  RoomParticipant,
  RoomSnapshot,
  RoomView,
} from "@/rooms/domain/room";
import { propertyConfig } from "@/test/property";

type HostView = Extract<RoomView, { role: "host" }>;

function makeParticipant(
  id: string,
  ordinal: number,
  removed = false,
): RoomParticipant {
  return {
    id,
    ordinal,
    displayName: `Participant ${ordinal}`,
    avatarUrl: null,
    isGuest: ordinal % 2 === 1,
    removed,
    erased: false,
    done: false,
  };
}

function canonicalRoom(
  fields: Pick<
    RoomSnapshot,
    "participants" | "items" | "claims" | "serviceFeeBasisPoints" | "fixedFeeCents" | "totalCents"
  >,
): RoomSnapshot {
  return {
    id: "room-canonical-order",
    revision: 1,
    status: "closed",
    title: "Canonical order",
    occurredOn: "2026-09-23",
    selfParticipantId: fields.participants[0].id,
    topic: null,
    discountCents: 0,
    ...fields,
  };
}

function canonicalPreview(room: RoomSnapshot) {
  const routes: RoomFinalizationParticipant[] = room.participants
    .filter(({ removed }) => !removed)
    .map(({ id, isGuest }) => ({ roomParticipantId: id, userId: isGuest ? null : `user-${id}` }));
  const view: HostView = {
    role: "host",
    room,
    groupTarget: { kind: "new", name: "Canonical" },
    // previewRoomDivision replaces these refs with ones routed from `routes`.
    participantRefs: [],
  };
  return previewRoomDivision(view, routes);
}

function expectCanonicalShares(room: RoomSnapshot, expected: Record<string, number>) {
  const preview = canonicalPreview(room);
  const canonical = Object.fromEntries(
    preview.roomParticipantIds.map((id, idx): [string, number] => [id, preview.payload.shares[idx]]),
  );
  expect(canonical).toEqual(expected);
  const projection = projectRoomMoney(room);
  expect(projection.ok).toBe(true);
  if (!projection.ok) return;
  for (const [id, cents] of Object.entries(expected)) {
    expect(projection.value.byParticipant[id].withFeeCents).toBe(cents);
  }
}

describe("projectRoomMoney", () => {
  describe("(a) property test with PROPERTY_RUNS (>= 200)", () => {
    it("matches the canonical routed preview shares and total for random fully-claimed closed rooms", () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 8 }), // activeCount
          fc.integer({ min: 0, max: 3 }), // removedCount
          fc.integer({ min: 1, max: 8 }), // itemCount
          fc.integer({ min: 0, max: 3000 }), // serviceFeeBasisPoints
          fc.integer({ min: 0, max: 2000 }), // fixedFeeCents
          fc.integer({ min: 0, max: 100 }), // discountPercent
          fc.array(
            fc.record({
              quantityMilliunits: fc.oneof(
                fc.integer({ min: 1, max: 5 }).map((units) => units * 1000),
                fc.integer({ min: 100, max: 5000 }),
              ),
              unitPriceCents: fc.integer({ min: 1, max: 3000 }),
              weights: fc.array(fc.integer({ min: 0, max: 1000 }), {
                minLength: 1,
                maxLength: 8,
              }),
            }),
            { minLength: 1, maxLength: 8 },
          ),
          (
            activeCount,
            removedCount,
            rawItemCount,
            serviceFeeBasisPoints,
            fixedFeeCents,
            discountPercent,
            itemSeeds,
          ) => {
            const actualItemCount = Math.min(rawItemCount, itemSeeds.length);
            fc.pre(actualItemCount >= 1);

            const participants: RoomParticipant[] = [];
            for (let i = 0; i < activeCount; i++) {
              participants.push(makeParticipant(`p-active-${i}`, i, false));
            }
            for (let i = 0; i < removedCount; i++) {
              participants.push(
                makeParticipant(`p-removed-${i}`, activeCount + i, true),
              );
            }

            const items: RoomItem[] = [];
            const claims: RoomClaim[] = [];
            let subtotal = 0;

            for (let j = 0; j < actualItemCount; j++) {
              const seed = itemSeeds[j];
              const quantityMilliunits = seed.quantityMilliunits;
              const unitPriceCents = seed.unitPriceCents;
              const lineTotal = computeExpenseLineTotalCents(
                quantityMilliunits as ExpenseQuantity,
                unitPriceCents as ExpenseCents,
              );
              fc.pre(lineTotal.ok);
              const totalPriceCents = lineTotal.value;
              fc.pre(totalPriceCents > 0);
              subtotal += totalPriceCents;

              const itemId = `item-${j}`;
              items.push({
                id: itemId,
                ordinal: j,
                revision: 1,
                description: `Item ${j}`,
                quantityMilliunits,
                unitPriceCents,
                totalPriceCents,
                splitMode: "per_unit",
              });

              const capacity = quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;

              // Partition capacity across active participants
              const rawWeights = Array.from(
                { length: activeCount },
                (_, idx) => seed.weights[idx] ?? 0,
              );
              let sumW = rawWeights.reduce((a, b) => a + b, 0);
              if (sumW === 0) {
                rawWeights[0] = 1;
                sumW = 1;
              }

              let baseSum = 0;
              const bases: number[] = [];
              const remainders: { remainder: number; index: number }[] = [];

              for (let k = 0; k < activeCount; k++) {
                const prod = capacity * rawWeights[k];
                const base = Math.floor(prod / sumW);
                bases.push(base);
                remainders.push({ remainder: prod - base * sumW, index: k });
                baseSum += base;
              }

              const leftover = capacity - baseSum;
              remainders.sort((a, b) =>
                a.remainder === b.remainder
                  ? a.index - b.index
                  : b.remainder - a.remainder,
              );
              for (let k = 0; k < leftover; k++) {
                bases[remainders[k].index] += 1;
              }

              // Verify partition sums to capacity
              expect(bases.reduce((a, b) => a + b, 0)).toBe(capacity);

              for (let k = 0; k < activeCount; k++) {
                if (bases[k] > 0) {
                  claims.push({
                    itemId,
                    participantId: participants[k].id,
                    ticks: bases[k],
                  });
                }
              }

              // Optionally add a claim for a removed participant to verify it is ignored
              if (removedCount > 0) {
                claims.push({
                  itemId,
                  participantId: participants[activeCount].id,
                  ticks: 500,
                });
              }
            }

            fc.pre(subtotal <= (MAX_EXPENSE_CENTS as number));

            const serviceFee = computeServiceFeeCents(
              subtotal,
              serviceFeeBasisPoints,
            );
            fc.pre(serviceFee.ok);

            const discountCents = Math.floor((subtotal * discountPercent) / 100);
            const grandTotal = subtotal + serviceFee.value + fixedFeeCents - discountCents;
            fc.pre(grandTotal >= 1 && grandTotal <= (MAX_EXPENSE_CENTS as number));

            const room: RoomSnapshot = {
              id: "room-prop-test",
              revision: 1,
              status: "closed",
              title: "Property Test Room",
              occurredOn: "2026-09-23",
              serviceFeeBasisPoints,
              fixedFeeCents,
              discountCents,
              totalCents: grandTotal,
              selfParticipantId: participants[0].id,
              items,
              participants,
              claims,
              topic: null,
            };

            const preview = canonicalPreview(room);

            const projectionResult = projectRoomMoney(room);
            expect(projectionResult.ok).toBe(true);
            if (!projectionResult.ok) return;

            const projection = projectionResult.value;

            const previewTotal = preview.payload.shares.reduce((a, b) => a + b, 0);
            expect(projection.totalCents).toBe(previewTotal);
            expect(projection.itemsSubtotalCents).toBe(subtotal);
            expect(projection.claimedItemsCents).toBe(subtotal);
            expect(projection.unclaimedItemsCents).toBe(0);
            expect(projection.unownedLineCount).toBe(0);

            preview.roomParticipantIds.forEach((id, idx) => {
              const money = projection.byParticipant[id];
              expect(money).toBeDefined();
              expect(money.withFeeCents).toBe(preview.payload.shares[idx]);
            });
          },
        ),
        propertyConfig(200),
      );
    });
  });

  describe("(c) canonical fee order over routed rooms", () => {
    const host = makeParticipant("host", 0);
    const guest = makeParticipant("guest", 1);
    const account = makeParticipant("account", 2);
    const lineItem = (ordinal: number, id: string, unitPriceCents: number): RoomItem => ({
      id,
      ordinal,
      revision: 1,
      description: id,
      quantityMilliunits: 1_000,
      unitPriceCents,
      totalPriceCents: unitPriceCents,
      splitMode: "per_unit",
    });

    it("gives fixed-fee cents to users before a guest", () => {
      expectCanonicalShares(
        canonicalRoom({
          participants: [host, guest, account],
          items: [lineItem(0, "meal", 3_000)],
          claims: [
            { itemId: "meal", participantId: "host", ticks: 40_000 },
            { itemId: "meal", participantId: "guest", ticks: 40_000 },
            { itemId: "meal", participantId: "account", ticks: 40_000 },
          ],
          serviceFeeBasisPoints: 0,
          fixedFeeCents: 2,
          totalCents: 3_002,
        }),
        { host: 1_001, guest: 1_000, account: 1_001 },
      );
    });

    it("splits a tied service fee users first, then the guest", () => {
      const room = canonicalRoom({
        participants: [host, guest, account],
        items: [lineItem(0, "a", 1_000), lineItem(1, "b", 1_000), lineItem(2, "c", 1_000)],
        claims: [
          { itemId: "a", participantId: "host", ticks: 120_000 },
          { itemId: "b", participantId: "account", ticks: 120_000 },
          { itemId: "c", participantId: "guest", ticks: 120_000 },
        ],
        serviceFeeBasisPoints: 5,
        fixedFeeCents: 0,
        totalCents: 3_002,
      });
      expectCanonicalShares(room, { host: 1_001, guest: 1_000, account: 1_001 });
      expect(projectRoomMoney(room)).toMatchObject({ ok: true, value: { unclaimedItemsCents: 0 } });
    });

    it("keeps a users-only room on host-first fee order", () => {
      expectCanonicalShares(
        canonicalRoom({
          participants: [host, account],
          items: [lineItem(0, "meal", 2_000)],
          claims: [
            { itemId: "meal", participantId: "host", ticks: 60_000 },
            { itemId: "meal", participantId: "account", ticks: 60_000 },
          ],
          serviceFeeBasisPoints: 0,
          fixedFeeCents: 1,
          totalCents: 2_001,
        }),
        { host: 1_001, account: 1_000 },
      );
    });
  });

  describe("(b) partially claimed room", () => {
    it("satisfies claimedItemsCents + unclaimedItemsCents === itemsSubtotalCents and consistent byItem", () => {
      const room: RoomSnapshot = {
        id: "room-partial-test",
        revision: 1,
        status: "open",
        title: "Partially Claimed Room",
        occurredOn: "2026-09-23",
        serviceFeeBasisPoints: 1000,
        fixedFeeCents: 100,
        discountCents: 0,
        totalCents: 1600,
        selfParticipantId: "p-alice",
        items: [
          {
            id: "item-2units",
            ordinal: 0,
            revision: 1,
            description: "2-unit item",
            quantityMilliunits: 2000,
            unitPriceCents: 500,
            totalPriceCents: 1000,
            splitMode: "per_unit",
          },
          {
            id: "item-single",
            ordinal: 1,
            revision: 1,
            description: "1-unit item",
            quantityMilliunits: 1000,
            unitPriceCents: 300,
            totalPriceCents: 300,
            splitMode: "per_unit",
          },
        ],
        participants: [
          makeParticipant("p-alice", 0),
          makeParticipant("p-bob", 1),
        ],
        claims: [
          // Alice owns exactly half of the 2-unit line (120,000 of 240,000 ticks)
          { itemId: "item-2units", participantId: "p-alice", ticks: 120_000 },
          // Bob owns 1/3 of the 1-unit line (40,000 of 120,000 ticks)
          { itemId: "item-single", participantId: "p-bob", ticks: 40_000 },
        ],
        topic: null,
      };

      const result = projectRoomMoney(room);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const proj = result.value;

      // Invariants
      expect(proj.itemsSubtotalCents).toBe(1300);
      expect(proj.claimedItemsCents + proj.unclaimedItemsCents).toBe(
        proj.itemsSubtotalCents,
      );
      expect(proj.unownedLineCount).toBe(2);

      // Participant owning half of a 2-unit line gets half its cents
      const item2Units = proj.byItem["item-2units"];
      expect(item2Units).toBeDefined();
      expect(item2Units.remainingTicks).toBe(120_000);
      expect(item2Units.unclaimedCents).toBe(500); // 1000 / 2 = 500
      expect(item2Units.claims).toHaveLength(1);
      expect(item2Units.claims[0].participantId).toBe("p-alice");
      expect(item2Units.claims[0].amountCents).toBe(500);

      // byItem consistency
      const itemSingle = proj.byItem["item-single"];
      expect(itemSingle).toBeDefined();
      expect(itemSingle.remainingTicks).toBe(80_000);
      expect(itemSingle.claims[0].amountCents + itemSingle.unclaimedCents).toBe(
        300,
      );

      const sumUnclaimed =
        item2Units.unclaimedCents + itemSingle.unclaimedCents;
      expect(sumUnclaimed).toBe(proj.unclaimedItemsCents);

      const sumClaimed =
        proj.byParticipant["p-alice"].itemsCents +
        proj.byParticipant["p-bob"].itemsCents;
      expect(sumClaimed).toBe(proj.claimedItemsCents);
    });
  });

  describe("(c) removed participants contribute nothing", () => {
    it("ignores removed participants claims, items, fees, and byParticipant entries", () => {
      const roomWithRemoved: RoomSnapshot = {
        id: "room-removed-test",
        revision: 1,
        status: "open",
        title: "Removed Test",
        occurredOn: "2026-09-23",
        serviceFeeBasisPoints: 1000,
        fixedFeeCents: 200,
        discountCents: 0,
        totalCents: 1320,
        selfParticipantId: "p-host",
        items: [
          {
            id: "item-1",
            ordinal: 0,
            revision: 1,
            description: "Item 1",
            quantityMilliunits: 1000,
            unitPriceCents: 1000,
            totalPriceCents: 1000,
            splitMode: "per_unit",
          },
        ],
        participants: [
          makeParticipant("p-host", 0, false),
          makeParticipant("p-guest", 1, false),
          makeParticipant("p-removed", 2, true),
        ],
        claims: [
          { itemId: "item-1", participantId: "p-host", ticks: 60_000 },
          // Removed participant has claims
          { itemId: "item-1", participantId: "p-removed", ticks: 60_000 },
        ],
        topic: null,
      };

      const result = projectRoomMoney(roomWithRemoved);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const proj = result.value;

      // Removed participant is not in byParticipant
      expect(proj.byParticipant["p-removed"]).toBeUndefined();
      expect(proj.byParticipant["p-host"]).toBeDefined();
      expect(proj.byParticipant["p-guest"]).toBeDefined();

      // Removed participant's claim is ignored on the item line
      const itemMoney = proj.byItem["item-1"];
      expect(itemMoney.claims).toHaveLength(1);
      expect(itemMoney.claims[0].participantId).toBe("p-host");
      expect(itemMoney.claims[0].amountCents).toBe(500);

      // The 60_000 ticks from removed are treated as unclaimed
      expect(itemMoney.remainingTicks).toBe(60_000);
      expect(itemMoney.unclaimedCents).toBe(500);

      // Fixed fee (200 cents) is split evenly between the 2 active participants (100 cents each)
      // Host: 500 items + 50 service fee + 100 fixed fee = 650
      // Guest: 0 items + 0 service fee + 100 fixed fee = 100
      expect(proj.byParticipant["p-host"].withFeeCents).toBe(650);
      expect(proj.byParticipant["p-guest"].withFeeCents).toBe(100);
      expect(proj.byParticipant["p-host"].lineCount).toBe(1);
      expect(proj.byParticipant["p-guest"].lineCount).toBe(0);
    });
  });
});

describe("leftover cents of a whole bill", () => {
  /** One line per price, each split evenly among the people it names. */
  function sharedRoom(people: number, prices: readonly number[], sharers: (line: number) => readonly number[]): RoomSnapshot {
    const participants = Array.from({ length: people }, (_, index) => makeParticipant(`p-${index}`, index));
    return canonicalRoom({
      participants,
      items: prices.map((cents, line) => ({
        id: `i-${line}`, ordinal: line, revision: 1, description: `Item ${line}`, quantityMilliunits: 1_000,
        unitPriceCents: cents, totalPriceCents: cents, splitMode: "shared",
      })),
      claims: prices.flatMap((_, line) =>
        splitTicksEvenly(ROOM_TICKS_PER_UNIT, sharers(line).map((index) => `p-${index}`))
          .map((share) => ({ ...share, itemId: `i-${line}` }))),
      serviceFeeBasisPoints: 0, fixedFeeCents: 0, totalCents: prices.reduce((sum, cents) => sum + cents, 0),
    });
  }

  function itemsCents(room: RoomSnapshot): number[] {
    const money = projectRoomMoney(room);
    if (!money.ok) throw new Error(money.issue.code);
    return room.participants.map(({ id }) => money.value.byParticipant[id].itemsCents);
  }

  const prices = fc.array(fc.integer({ min: 1, max: 20_000 }), { minLength: 1, maxLength: 25 });
  const people = fc.integer({ min: 2, max: 13 });

  it("keeps people who shared every line within a cent of each other", () => {
    fc.assert(fc.property(people, prices, (count, cents) => {
      const everyone = Array.from({ length: count }, (_, index) => index);
      const spent = itemsCents(sharedRoom(count, cents, () => everyone));
      expect(Math.max(...spent) - Math.min(...spent)).toBeLessThanOrEqual(1);
    }), propertyConfig(100));
  });

  it("moves nobody's amount when someone joins a line they are not on", () => {
    fc.assert(fc.property(people, prices, fc.nat(), (count, cents, seed) => {
      const line = seed % cents.length;
      const before = (at: number) => [at % count];
      const joined = (at: number) => (at === line ? [at % count, (at + 1) % count] : before(at));
      const [old, now] = [before, joined].map((sharers) => itemsCents(sharedRoom(count, cents, sharers)));
      const outside = old.flatMap((_, index) => (joined(line).includes(index) ? [] : [index]));
      expect(outside.map((index) => now[index])).toEqual(outside.map((index) => old[index]));
    }), propertyConfig(100));
  });
});

describe("explainParticipantTotal", () => {
  const line = (ordinal: number, id: string, description: string, totalPriceCents: number): RoomItem => ({
    id,
    ordinal,
    revision: 1,
    description,
    quantityMilliunits: 1000,
    unitPriceCents: totalPriceCents,
    totalPriceCents,
    splitMode: "shared",
  });
  const items = [
    line(0, "picanha", "Picanha", 9000),
    line(1, "pizza", "Pizza", 6000),
    line(2, "vinho", "Vinho", 10000),
    line(3, "coca-1", "Diet Coke", 600),
    line(4, "coca-2", "Diet Coke", 600),
    { ...line(5, "chopp", "Chopp", 8000), quantityMilliunits: 8000, unitPriceCents: 1000, splitMode: "per_unit" as const },
    line(6, "suco-1", "Suco", 500),
    line(7, "suco-2", "Suco", 500),
  ];
  const people = [makeParticipant("p-ana", 1), makeParticipant("p-bia", 2), makeParticipant("p-caio", 3)];
  const claim = (itemId: string, participantId: string, ticks: number): RoomClaim => ({ itemId, participantId, ticks });
  const room = canonicalRoom({
    participants: people,
    items,
    claims: [
      claim("picanha", "p-ana", 120_000),
      claim("pizza", "p-ana", 40_000),
      claim("pizza", "p-bia", 40_000),
      claim("pizza", "p-caio", 40_000),
      claim("vinho", "p-ana", 72_000),
      claim("vinho", "p-bia", 48_000),
      claim("coca-1", "p-ana", 120_000),
      claim("coca-2", "p-ana", 60_000),
      claim("coca-2", "p-bia", 60_000),
      claim("chopp", "p-ana", 240_000),
      claim("suco-1", "p-ana", 120_000),
    ],
    serviceFeeBasisPoints: 1000,
    fixedFeeCents: 300,
    totalCents: 39_020,
  });
  const explain = (participantId: string) => {
    const money = projectRoomMoney(room);
    if (!money.ok) throw new Error("fixture does not project");
    return explainParticipantTotal(room, participantId, money.value);
  };

  it("names every line the person has, then the fees", () => {
    expect(explain("p-ana")).toEqual({
      operands: [
        { op: "start", label: "Picanha", cents: 9000 },
        { op: "add", label: "Pizza por 3", cents: 2000 },
        { op: "add", label: "60% de Vinho", cents: 6000 },
        { op: "add", label: "1½ × Diet Coke", cents: 900 },
        { op: "add", label: "2 × Chopp", cents: 2000 },
        { op: "add", label: "Suco", cents: 500 },
        { op: "add", label: "Taxa de serviço (10%)", cents: 2040 },
        { op: "add", label: "Taxas fixas", cents: 100 },
      ],
      resultCents: 22_540,
    });
  });

  it("starts from the fixed fee when the person has no line", () => {
    const money = projectRoomMoney({ ...room, claims: [] });
    if (!money.ok) throw new Error("fixture does not project");
    expect(explainParticipantTotal(room, "p-ana", money.value)).toEqual({
      operands: [{ op: "start", label: "Taxas fixas", cents: 100 }],
      resultCents: 100,
    });
  });
});

describe("roomLeftoverItems", () => {
  const pizza: RoomItem = {
    id: "item-pizza",
    ordinal: 0,
    revision: 1,
    description: "Pizza",
    quantityMilliunits: 1000,
    unitPriceCents: 10000,
    totalPriceCents: 10000,
    splitMode: "shared",
  };
  const agua: RoomItem = {
    id: "item-agua",
    ordinal: 1,
    revision: 1,
    description: "Água",
    quantityMilliunits: 1000,
    unitPriceCents: 3000,
    totalPriceCents: 3000,
    splitMode: "per_unit",
  };
  const cerveja: RoomItem = {
    id: "item-cerveja",
    ordinal: 2,
    revision: 1,
    description: "Cerveja",
    quantityMilliunits: 2000,
    unitPriceCents: 1200,
    totalPriceCents: 2400,
    splitMode: "per_unit",
  };

  it("lists the ticks no active person holds, in ordinal order, and leaves out fully held items", () => {
    const room = canonicalRoom({
      participants: [makeParticipant("p-ana", 1), makeParticipant("p-bia", 2), makeParticipant("p-carla", 3)],
      items: [cerveja, agua, pizza],
      claims: [
        { itemId: "item-cerveja", participantId: "p-ana", ticks: 120_000 },
        { itemId: "item-agua", participantId: "p-carla", ticks: 120_000 },
      ],
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      totalCents: 15400,
    });

    expect(roomLeftoverItems(room)).toEqual([
      { item: pizza, capacityTicks: 120_000, leftoverTicks: 120_000 },
      { item: cerveja, capacityTicks: 240_000, leftoverTicks: 120_000 },
    ]);
  });

  it("divides the free units of a line and leaves the marked ones out", () => {
    const unit = (id: string, ordinal: number): RoomItem => ({ ...agua, id, ordinal });
    const room = canonicalRoom({
      participants: [makeParticipant("p-ana", 1), makeParticipant("p-bia", 2)],
      items: [unit("coca-1", 0), unit("coca-2", 1), unit("coca-3", 2)],
      claims: [
        { itemId: "coca-2", participantId: "p-ana", ticks: 60_000 },
        { itemId: "coca-2", participantId: "p-bia", ticks: 60_000 },
      ],
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      totalCents: 9_000,
    });

    expect(roomLeftoverItems(room).map(({ item, leftoverTicks }) => [item.id, leftoverTicks])).toEqual([
      ["coca-1", 120_000],
      ["coca-3", 120_000],
    ]);
  });

  it("counts no claim held by a removed participant", () => {
    const room = canonicalRoom({
      participants: [makeParticipant("p-ana", 1), makeParticipant("p-dani", 2, true)],
      items: [agua],
      claims: [{ itemId: "item-agua", participantId: "p-dani", ticks: 120_000 }],
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      totalCents: 3000,
    });

    expect(roomLeftoverItems(room)).toEqual([
      { item: agua, capacityTicks: 120_000, leftoverTicks: 120_000 },
    ]);
  });
});

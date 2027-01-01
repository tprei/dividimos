import type { ExpenseItemPayload } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import type { RoomItem, RoomView } from "@/rooms/domain/room";
import { roomItemsFromReceipt } from "@/rooms/domain/room-lines";
import { truco } from "./groups";
import { bia, caio, duda, leo, marina, nina, rafa, tati } from "./people";
import { ROOM_ID } from "./rooms";
import { dateDaysAgo } from "./time";

type HostView = Extract<RoomView, { role: "host" }>;

function line(
  description: string,
  quantity: number,
  unitPriceCents: number,
  icon: ExpenseItemPayload["icon"],
): ExpenseItemPayload {
  return {
    description,
    quantityMilliunits: quantity * 1_000,
    unitPriceCents,
    totalPriceCents: quantity * unitPriceCents,
    icon,
  };
}

const breakfast = [
  line("Suco de laranja", 3, 1_200, "juice"),
  line("Pão na chapa", 2, 900, "bread"),
  line("Omelete", 1, 2_800, "eggs"),
  line("Chopp 300ml", 12, 1_075, "beer"),
];
const brunch = [
  ...breakfast,
  line("Pastel de feira", 6, 850, "bread"),
  line("Caipirinha de limão", 2, 2_200, "cocktail"),
];

interface BreakfastRoom {
  people: readonly Person[];
  receipt: readonly ExpenseItemPayload[];
  takers?: readonly (readonly Person[])[];
  guests?: readonly Person[];
}

function breakfastRoom({ people, receipt, takers = [], guests = [] }: BreakfastRoom): HostView {
  const items: RoomItem[] = roomItemsFromReceipt(receipt).map((item, ordinal) => ({
    ...item,
    id: `item-${ordinal}`,
    ordinal,
    revision: 1,
  }));
  return {
    role: "host",
    groupTarget: { kind: "existing", groupId: truco.group.id },
    participantRefs: people.map((person) => ({
      participantId: person.id,
      ref: guests.includes(person)
        ? { kind: "guest", guestId: null, displayName: person.name }
        : { kind: "user", userId: person.id },
    })),
    room: {
      id: ROOM_ID,
      revision: 1,
      status: "open",
      title: "Padaria do Bairro",
      occurredOn: dateDaysAgo(0),
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
      totalCents: items.reduce((sum, item) => sum + item.totalPriceCents, 0),
      selfParticipantId: marina.id,
      items,
      participants: people.map((person, ordinal) => ({
        id: person.id,
        ordinal,
        displayName: person.name,
        avatarUrl: null,
        isGuest: guests.includes(person),
        removed: false,
        erased: false,
        done: false,
      })),
      claims: takers.flatMap((sharing, index) =>
        splitTicksEvenly(
          TICKS_PER_UNIT,
          sharing.map(({ id }) => id),
        ).map((share) => ({
          itemId: items[index].id,
          ...share,
        })),
      ),
      topic: null,
    },
  };
}

export const unitsPair = breakfastRoom({ people: [marina, caio], receipt: breakfast });

const marinaPicked = breakfastRoom({
  people: [marina, caio],
  receipt: breakfast,
  takers: [[marina], [marina], [marina], [marina, caio]],
});
export const unitsPairGuest: RoomView = {
  role: "participant",
  room: { ...marinaPicked.room, selfParticipantId: caio.id },
};

export const unitsTable = breakfastRoom({ people: [marina, caio, bia, rafa], receipt: brunch });
const everyone = [marina, caio, bia, rafa, duda, nina, leo, tati];
export const unitsCrowd = breakfastRoom({
  people: everyone,
  receipt: brunch,
  takers: [everyone, [bia, rafa], [duda, nina, leo], [caio]],
  guests: [bia, duda, leo],
});

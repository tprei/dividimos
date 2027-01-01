import { UNREADABLE_PERSON_NAME } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { useRoomStore } from "@/rooms/application/room-store";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import type { OpenRoom, RoomItem, RoomView } from "@/rooms/domain/room";
import { roomItemsFromReceipt } from "@/rooms/domain/room-lines";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { discountedBill } from "./bills";
import { bia, caio, marina, rafa } from "./people";
import { receipt } from "./receipts";
import { truco } from "./groups";
import { dateDaysAgo, minutesAgo } from "./time";

type HostView = Extract<RoomView, { role: "host" }>;

interface SampleRoom {
  status: "open" | "closed";
  people: readonly Person[];
  takers: readonly (readonly Person[])[];
}

export const ROOM_ID = "3f1c7a52-8d0e-4b6a-9c41-5e2f7d90ab13";

const items: RoomItem[] = receipt.items
  .flatMap((item) => Array.from({ length: item.quantity }, () => item))
  .map((item, ordinal) => ({
    id: `item-${ordinal}`,
    ordinal,
    revision: 1,
    description: item.description,
    icon: item.icon,
    quantityMilliunits: 1_000,
    unitPriceCents: item.unitPriceCents,
    totalPriceCents: item.unitPriceCents,
    splitMode: "shared",
  }));

function sampleRoom({ status, people, takers }: SampleRoom): HostView {
  return {
    role: "host",
    groupTarget: { kind: "existing", groupId: truco.group.id },
    participantRefs: people.map(({ id }) => ({ participantId: id, ref: { kind: "user", userId: id } })),
    room: {
      id: ROOM_ID,
      revision: 1,
      status,
      title: "Boteco da Esquina",
      occurredOn: dateDaysAgo(0),
      serviceFeeBasisPoints: 1_000,
      fixedFeeCents: 0,
      discountCents: 0,
      totalCents: receipt.totalCents,
      selfParticipantId: marina.id,
      items,
      participants: people.map((person, ordinal) => ({
        id: person.id,
        ordinal,
        displayName: person.name,
        avatarUrl: null,
        isGuest: false,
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

const table = [marina, caio, bia, rafa];

export const newRoom = sampleRoom({ status: "open", people: [marina], takers: [] });
export const busyRoom = sampleRoom({
  status: "open",
  people: table,
  takers: [table, [marina, bia], [caio], [caio], [rafa], [marina], [], [], [bia]],
});
export const closedRoom: HostView = {
  ...sampleRoom({
    status: "closed",
    people: table,
    takers: [table, [marina, bia], [caio], [caio], [rafa], [marina], [rafa], [caio], [bia], [marina], [rafa]],
  }),
  groupTarget: { kind: "new", name: "Sexta no bar" },
};

const NAMES_WITHOUT_ACCOUNT = new Map([
  [bia.id, "Léo Andrade"],
  [rafa.id, "Zeca"],
]);

/** Two of the four came in without an account. */
export const closedRoomWithGuests: HostView = {
  ...closedRoom,
  groupTarget: { kind: "existing", groupId: truco.group.id },
  participantRefs: closedRoom.participantRefs.filter(({ participantId }) => !NAMES_WITHOUT_ACCOUNT.has(participantId)),
  room: {
    ...closedRoom.room,
    participants: closedRoom.room.participants.map((person) => {
      const displayName = NAMES_WITHOUT_ACCOUNT.get(person.id);
      return displayName === undefined ? person : { ...person, displayName, isGuest: true };
    }),
  },
};

export const roomWithUnreadableName: HostView = {
  ...busyRoom,
  participantRefs: busyRoom.participantRefs.filter(({ participantId }) => participantId !== bia.id),
  room: {
    ...busyRoom.room,
    participants: busyRoom.room.participants.map((person) =>
      person.id === bia.id ? { ...person, displayName: UNREADABLE_PERSON_NAME, isGuest: true } : person,
    ),
  },
};

const delivery = discountedBill.current;

export const deliveryRoom: RoomView = {
  role: "participant",
  room: {
    ...closedRoom.room,
    status: "open",
    title: delivery.title,
    occurredOn: delivery.occurredOn,
    serviceFeeBasisPoints: delivery.serviceFeeBasisPoints,
    fixedFeeCents: delivery.fixedFeeCents,
    discountCents: delivery.discountCents,
    totalCents: delivery.totalCents,
    items: roomItemsFromReceipt(delivery.payload.items).map((item, ordinal) => ({
      ...item,
      id: `item-${ordinal}`,
      ordinal,
      revision: 1,
    })),
    claims: [marina, caio, bia].map(({ id }, index) => ({
      itemId: `item-${index}`,
      participantId: id,
      ticks: TICKS_PER_UNIT,
    })),
  },
};

export function openSampleRoom(view: RoomView, digits: string | null = "4827"): void {
  const joinToken = `armj1_${"A".repeat(43)}`;
  const number = digits === null ? undefined : { digits, joinToken, expiresAt: Date.now() + 5 * 60_000 };
  writeCredentials(view.room.id, { joinToken, roomKey: "A".repeat(43), number });
  const rooms = useRoomStore.getState();
  rooms.install(view);
  rooms.setConnected(view.room.id, true);
}

export const roomInTruco: OpenRoom = {
  id: ROOM_ID,
  groupId: truco.group.id,
  status: "open",
  revision: 1,
  host: caio,
  createdAt: minutesAgo(20),
  itemCount: items.length,
  ownedItemCount: 0,
  expenseId: null,
  locked: false,
  title: "Boteco da Esquina",
  occurredOn: dateDaysAgo(0),
  totalCents: receipt.totalCents,
  claimers: [],
  joined: false,
};

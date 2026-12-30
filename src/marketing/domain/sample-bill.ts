import type { ItemIcon } from "@/expenses/domain/item-icons";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import type { RoomClaim, RoomItem, RoomParticipant, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { roomItemsFromReceipt } from "@/rooms/domain/room-lines";
import { ANA, BRUNO, CARLA, DIEGO, type SamplePerson } from "./sample-people";

interface OrderedLine {
  description: string;
  icon: ItemIcon;
  unitPriceCents: number;
  hadBy: readonly (readonly SamplePerson[])[];
}

export interface PrintedBill {
  place: string;
  table: string;
  lines: { description: string; quantity: number; cents: number }[];
  totalCents: number;
}

const PEOPLE = [ANA, BRUNO, CARLA, DIEGO];
export const VISITOR = CARLA;

const PLACE = "Boteco da Esquina";
const TABLE = "Mesa 07";
const SERVICE_FEE_BASIS_POINTS = 1_000;
const TOTAL_CENTS = 25_289;

const ORDERED: readonly OrderedLine[] = [
  { description: "Picanha na chapa", icon: "meat", unitPriceCents: 8_990, hadBy: [[ANA, BRUNO, DIEGO]] },
  { description: "Porção de fritas", icon: "fries", unitPriceCents: 3_200, hadBy: [PEOPLE] },
  {
    description: "Chopp 300ml",
    icon: "beer",
    unitPriceCents: 1_290,
    hadBy: [[BRUNO], [BRUNO], [BRUNO], [DIEGO], [DIEGO]],
  },
  { description: "Caipirinha", icon: "caipirinha", unitPriceCents: 1_800, hadBy: [[ANA], [CARLA]] },
  { description: "Guaraná lata", icon: "soda", unitPriceCents: 750, hadBy: [[CARLA]] },
];

function roomItems(): RoomItem[] {
  const printed = ORDERED.map(({ description, icon, unitPriceCents, hadBy }) => ({
    description,
    icon,
    unitPriceCents,
    quantityMilliunits: hadBy.length * 1_000,
    totalPriceCents: unitPriceCents * hadBy.length,
  }));
  const drafts = roomItemsFromReceipt(printed);
  return drafts.map((draft, ordinal) => ({ ...draft, id: `item-${ordinal}`, ordinal, revision: 1 }));
}

function friendsClaims(): RoomClaim[] {
  return ORDERED.flatMap(({ hadBy }) => hadBy).flatMap((owners, ordinal) => {
    const present = owners.filter((person) => person !== VISITOR).map(({ id }) => id);
    return splitTicksEvenly(TICKS_PER_UNIT, present).map((share) => ({ itemId: `item-${ordinal}`, ...share }));
  });
}

function participant({ id, name }: SamplePerson, ordinal: number): RoomParticipant {
  return {
    id,
    ordinal,
    displayName: name,
    avatarUrl: null,
    isGuest: false,
    removed: false,
    erased: false,
    done: false,
  };
}

export function printedBill(): PrintedBill {
  return {
    place: PLACE,
    table: TABLE,
    lines: ORDERED.map(({ description, unitPriceCents, hadBy }) => ({
      description,
      quantity: hadBy.length,
      cents: unitPriceCents * hadBy.length,
    })),
    totalCents: TOTAL_CENTS,
  };
}

function barRoom(visitorName: string): RoomSnapshot {
  return {
    id: "boteco-da-esquina",
    revision: 1,
    status: "open",
    title: PLACE,
    occurredOn: "2026-01-16",
    serviceFeeBasisPoints: SERVICE_FEE_BASIS_POINTS,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: TOTAL_CENTS,
    selfParticipantId: VISITOR.id,
    items: roomItems(),
    participants: PEOPLE.map((person, ordinal) =>
      participant(person === VISITOR ? { ...person, name: visitorName } : person, ordinal),
    ),
    claims: friendsClaims(),
    topic: null,
  };
}

export function visitorRoom(visitorName: string = VISITOR.name): RoomView {
  return { role: "participant", room: barRoom(visitorName) };
}

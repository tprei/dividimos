import { splitTicksEvenly } from "@/rooms/domain/claims";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { applyItemEdits } from "@/rooms/domain/item-edits";
import type { RoomClaim, RoomItem, RoomParticipant, RoomView } from "@/rooms/domain/room";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";

interface ExampleItem {
  description: string;
  icon?: string;
  unitPriceCents: number;
  quantityMilliunits: number;
  owners: Readonly<Record<string, number>>;
  tally: boolean;
}

function person(
  id: string,
  displayName: string,
  overrides: Partial<RoomParticipant> = {},
): Omit<RoomParticipant, "ordinal"> {
  return { id, displayName, avatarUrl: null, isGuest: false, removed: false, erased: false, done: false, ...overrides };
}

function evenly(ticks: number, ids: readonly string[]): Record<string, number> {
  return Object.fromEntries(splitTicksEvenly(ticks, ids).map((share) => [share.participantId, share.ticks]));
}

function line(description: string, icon: string, unitPriceCents: number, ...ownersByUnit: string[][]): ExampleItem[] {
  return ownersByUnit.map((ids) => ({
    description,
    icon,
    unitPriceCents,
    quantityMilliunits: 1_000,
    owners: evenly(TICKS_PER_UNIT, ids),
    tally: false,
  }));
}

function tally(
  description: string,
  icon: string,
  unitPriceCents: number,
  units: number,
  unitsByPerson: Readonly<Record<string, number>>,
): ExampleItem[] {
  const owners = Object.fromEntries(Object.entries(unitsByPerson).map(([id, count]) => [id, count * TICKS_PER_UNIT]));
  return [{ description, icon, unitPriceCents, quantityMilliunits: units * 1_000, owners, tally: true }];
}

function room(input: {
  title: string;
  people: Omit<RoomParticipant, "ordinal">[];
  items: ExampleItem[];
  serviceFeeBasisPoints?: number;
}): RoomView {
  const { title, people, serviceFeeBasisPoints = 0 } = input;
  const items = input.items.map(
    ({ description, icon, unitPriceCents, quantityMilliunits, tally: counted }, ordinal): RoomItem => ({
      id: `item-${ordinal}`,
      ordinal,
      revision: 1,
      description,
      icon,
      quantityMilliunits,
      unitPriceCents,
      totalPriceCents: Math.round((unitPriceCents * quantityMilliunits) / 1_000),
      splitMode: counted ? "per_unit" : "shared",
    }),
  );
  const claims = input.items.flatMap(({ owners }, ordinal): RoomClaim[] =>
    Object.entries(owners).map(([participantId, ticks]) => ({ itemId: `item-${ordinal}`, participantId, ticks })),
  );
  const subtotalCents = items.reduce((sum, item) => sum + item.totalPriceCents, 0);
  const fee = computeServiceFeeCents(subtotalCents, serviceFeeBasisPoints);
  return {
    role: "host",
    groupTarget: { kind: "new", name: title },
    participantRefs: [],
    room: {
      id: "example-room",
      revision: 1,
      status: "open",
      title,
      occurredOn: "2026-12-22",
      serviceFeeBasisPoints,
      fixedFeeCents: 0,
      discountCents: 0,
      totalCents: subtotalCents + (fee.ok ? fee.value : 0),
      selfParticipantId: people[0].id,
      items,
      participants: people.map((participant, ordinal) => ({ ...participant, ordinal })),
      claims,
      topic: null,
    },
  };
}

export function asGuest(view: RoomView, selfParticipantId: string): RoomView {
  return { role: "participant", room: { ...view.room, selfParticipantId } };
}

const th = person("th", "TH");
const berg = person("berg", "berg");
const bia = person("bia", "Bia", { done: true });
const duda = person("duda", "Duda", { isGuest: true });

export const clothesRoom = room({
  title: "Roupas",
  people: [th, berg],
  items: [
    ...line("HEATTECH HALF SOCKS", "other", 790, ["berg"]),
    ...line("HEATTECH SOCKS", "other", 790, ["th", "berg"]),
    ...line("DRY-EX T-shirt", "other", 2990, ["berg"]),
    ...line("HEATTECH EXW", "other", 2490, ["th"]),
    ...line("Ultra stretch pants", "other", 2990, ["th"]),
    ...line("Pleated wide pants", "other", 4990, []),
  ],
});

export const hotPotRoom = room({
  title: "Hot pot",
  people: [th, berg],
  items: [
    ...line("Spicy Beef Tallow Pot", "other", 1895, ["th", "berg"]),
    ...line("Mushroom", "produce", 600, ["th", "berg"]),
    ...line("Chicken Herbs", "produce", 1095, ["th", "berg"]),
    ...line("thick sliced tender beef", "meat", 1195, ["th"]),
    ...line("Sliced beef", "meat", 1195, []),
    ...line("Sliced Lamb", "meat", 750, []),
    ...line("Potato Sliced", "produce", 595, []),
    ...line("Enoku Mushrooms", "produce", 350, []),
    ...line("Lettuce", "produce", 1695, []),
    ...line("Premium Sliced Lamb", "meat", 675, []),
    ...line("Diet Coke", "soda", 200, ["th", "berg"], ["th", "berg"], ["th", "berg"]),
  ],
});

export const barRoom = room({
  title: "Bar do Zé",
  people: [th, berg, bia, duda],
  serviceFeeBasisPoints: 1_000,
  items: [
    ...line("Picanha na chapa", "meat", 6900, ["th", "berg", "bia", "duda"]),
    ...line("Batata frita", "fries", 3200, ["th", "bia", "duda"]),
    ...tally("Chope", "beer", 900, 8, { th: 3, berg: 2 }),
    ...line("Caipirinha", "caipirinha", 2200, ["bia"], []),
    ...line("Pudim", "dessert", 1500, ["bia"]),
  ],
});

export const settledBarRoom = room({
  title: "Bar do Zé",
  people: [th, berg, bia, duda],
  serviceFeeBasisPoints: 1_000,
  items: [
    ...line("Picanha na chapa", "meat", 6900, ["th", "berg", "bia", "duda"]),
    ...line("Batata frita", "fries", 3200, ["th", "bia", "duda"]),
    ...tally("Chope", "beer", 900, 8, { th: 3, berg: 5 }),
    ...line("Caipirinha", "caipirinha", 2200, ["bia"], ["berg", "duda"]),
    ...line("Diet Coke", "soda", 700, ["berg", "bia"], ["berg", "bia"]),
    ...line("Pudim", "dessert", 1500, ["bia"]),
  ],
});

const crowd = [
  person("ana", "Ana Beatriz Souza"),
  person("maria", "Maria Eduarda Vasconcelos"),
  person("joao", "João Pedro Lima", { done: true }),
  person("lu", "Lu", { isGuest: true }),
  person("rafa-c", "Rafael Costa"),
  person("rafa-m", "Rafael Moreira"),
  person("fernanda", "Fernanda Albuquerque", { done: true }),
  person("caio", "Caio Nunes"),
  person("tati", "Tatiana Reis", { isGuest: true }),
];

export const crowdedRoom = room({
  title: "Rodízio da firma",
  people: crowd,
  serviceFeeBasisPoints: 1_300,
  items: [
    ...line(
      "Hambúrguer artesanal com cheddar, bacon e cebola caramelizada",
      "burger",
      4_290,
      ["ana"],
      ["maria", "joao"],
      ["rafa-c", "rafa-m", "caio", "tati", "lu"],
      [],
      ["fernanda"],
      [],
    ),
    ...line("Costela no bafo para compartilhar", "meat", 128_990, ["ana", "maria", "joao", "rafa-c", "caio"]),
    ...tally("Água com gás", "water", 650, 14, { ana: 2, maria: 1, joao: 3, "rafa-m": 1, tati: 2 }),
    ...line(
      "Sobremesa",
      "dessert",
      2_450,
      crowd.map(({ id }) => id),
    ),
  ],
});

export const partlyOwnedRoom = room({
  title: "Churrascaria",
  people: [th, berg],
  items: [
    {
      description: "Costela no bafo para compartilhar",
      icon: "meat",
      unitPriceCents: 1_234_567,
      quantityMilliunits: 1_000,
      owners: { th: 84_000 },
      tally: false,
    },
    {
      description: "Pizza",
      icon: "other",
      unitPriceCents: 9_000,
      quantityMilliunits: 1_000,
      owners: { berg: 84_000 },
      tally: false,
    },
    ...line("Pudim", "dessert", 1_500, ["th"]),
  ],
});

export function withUnevenSplit(
  view: RoomView,
  itemId: string,
  partsByPerson: Readonly<Record<string, number>>,
): RoomView {
  const sum = Object.values(partsByPerson).reduce((running, part) => running + part, 0);
  const shares = Object.entries(partsByPerson).map(([participantId, part]) => ({
    participantId,
    ticks: (TICKS_PER_UNIT * part) / sum,
  }));
  return applyItemEdits(view, { [itemId]: { kind: "split", shares, revision: 1 } });
}

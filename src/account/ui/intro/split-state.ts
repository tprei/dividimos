import {
  INTRO_DEFAULT_SHARERS,
  INTRO_ITEMS,
  INTRO_PEOPLE,
  type IntroItemId,
  type IntroPersonId,
  type IntroSharers,
} from "@/account/domain/intro-demo-expense";

const HOP_FIRST_MS = 420;
const HOP_GAP_MS = 180;
const CAP_STEP_EM = 2.75;

export const [YOU, PAYER] = INTRO_PEOPLE;

/** Centers on the table's board, in em. */
const CAP_AT: Record<IntroItemId, { x: number; y: number }> = {
  chopp: { x: 11.0, y: 20.1 },
  batata: { x: 25.9, y: 28.5 },
  caipirinha: { x: 26.9, y: 19.9 },
  pastel: { x: 10.85, y: 28.5 },
  guarana: { x: 18.2, y: 28.5 },
};
const SEAT_AT: Record<IntroPersonId, { x: number; y: number }> = {
  voce: { x: 9.3, y: 33.4 },
  bia: { x: 18, y: 33.4 },
  leo: { x: 26.7, y: 33.4 },
};

const HOPS = INTRO_ITEMS.flatMap((item) =>
  INTRO_PEOPLE.flatMap((person) =>
    INTRO_DEFAULT_SHARERS[item.id].includes(person.id) ? [`${item.id}-${person.id}`] : [],
  ),
);

export interface CapPlace {
  leftEm: number;
  fromX: number;
  fromY: number;
  delayMs: number;
}

/** Where a person's cap rests under a dish, and how far it hops from their card to get there. */
export function capPlace(itemId: IntroItemId, personId: IntroPersonId, sharers: readonly IntroPersonId[]): CapPlace {
  const leftEm = (sharers.indexOf(personId) - (sharers.length - 1) / 2) * CAP_STEP_EM;
  const dish = CAP_AT[itemId];
  const seat = SEAT_AT[personId];
  return {
    leftEm,
    fromX: seat.x - dish.x - leftEm,
    fromY: seat.y - dish.y,
    delayMs: HOP_FIRST_MS + Math.max(0, HOPS.indexOf(`${itemId}-${personId}`)) * HOP_GAP_MS,
  };
}

export function toggled(sharers: IntroSharers, itemId: IntroItemId, personId: IntroPersonId): IntroSharers {
  const current = sharers[itemId];
  const next = INTRO_PEOPLE.filter((person) =>
    person.id === personId ? !current.includes(personId) : current.includes(person.id),
  ).map((person) => person.id);
  return { ...sharers, [itemId]: next };
}

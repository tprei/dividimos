import { avatarToneIndex, idHash } from "@/people/domain/display-name";

/** Each one is a drawing in `public/guest-animals`. */
export const GUEST_ANIMALS = [
  "alligator",
  "armadillo",
  "bee",
  "canary",
  "capybara",
  "caramel-dog",
  "cat",
  "crab",
  "dolphin",
  "hummingbird",
  "jaguar",
  "kiskadee",
  "ladybug",
  "macaw",
  "maned-wolf",
  "octopus",
  "otter",
  "owl",
  "penguin",
  "rabbit",
  "sea-turtle",
  "seahorse",
  "stingray",
  "toucan",
] as const;

export type GuestAnimal = (typeof GUEST_ANIMALS)[number];

export interface GuestLook {
  animal: GuestAnimal;
  tone: number;
}

const DRAFT_PREFIX = "guest_";
const TONES = 8;
const MOST_DRAWS = 10_000;

/** What a guest is called in a draft, whose look is already the one of the id they are recorded under. */
export function draftGuestId(guestId: string): string {
  return `${DRAFT_PREFIX}${guestId}`;
}

/** A guest's animal and color come from their id, so they are the same on every device and nothing else is stored. */
export function guestLook(id: string): GuestLook {
  const guestId = id.startsWith(DRAFT_PREFIX) ? id.slice(DRAFT_PREFIX.length) : id;
  return {
    animal: GUEST_ANIMALS[Math.floor(idHash(guestId) / TONES) % GUEST_ANIMALS.length],
    tone: avatarToneIndex(guestId),
  };
}

function drawId(newId: () => string, fits: (look: GuestLook) => boolean): string {
  let id = newId();
  for (let draws = 1; draws < MOST_DRAWS && !fits(guestLook(id)); draws += 1) id = newId();
  return id;
}

/** An id for a new guest, with an animal that none of the others has while there is one left. */
export function newGuestId(others: readonly string[], newId: () => string): string {
  const taken = new Set(others.map((id) => guestLook(id).animal));
  if (taken.size === GUEST_ANIMALS.length) return newId();
  return drawId(newId, ({ animal }) => !taken.has(animal));
}

/** An id for a guest who already has a look somewhere else, such as in a room. */
export function guestIdWithLook(look: GuestLook, newId: () => string): string {
  return drawId(newId, ({ animal, tone }) => animal === look.animal && tone === look.tone);
}

/**
 * The animals of a room, where people come in on their own and cannot see who was there. The first keeps the animal
 * of their id, and whoever comes later with the same one gets the next that is free. Takes everybody, because the
 * host and the others do not always agree on who is a guest.
 */
export function distinctAnimals(ids: readonly string[]): ReadonlyMap<string, GuestAnimal> {
  const animals = new Map<string, GuestAnimal>();
  const taken = new Set<GuestAnimal>();
  for (const id of ids) {
    const own = guestLook(id).animal;
    const start = GUEST_ANIMALS.indexOf(own);
    const inOrder = [...GUEST_ANIMALS.slice(start), ...GUEST_ANIMALS.slice(0, start)];
    const animal = inOrder.find((candidate) => !taken.has(candidate)) ?? own;
    animals.set(id, animal);
    taken.add(animal);
  }
  return animals;
}

import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import {
  animalsInGroup,
  distinctAnimals,
  draftGuestId,
  GUEST_ANIMALS,
  guestIdWithLook,
  guestLook,
  newGuestId,
} from "./guest-look";

const newId = () => crypto.randomUUID();

describe("how a guest looks", () => {
  it("has one drawing for every animal and no unlisted ones", () => {
    const drawings = readdirSync(new URL("../../../public/guest-animals/", import.meta.url))
      .map((file) => basename(file, ".svg"))
      .sort();
    expect(drawings).toEqual([...GUEST_ANIMALS]);
  });

  it("follows from the id alone, so it is the same on every device", () => {
    expect(guestLook("5b0c1d52-7a0e-4a53-9a55-0c8d9d1c2e10")).toEqual({ animal: "kiskadee", tone: 7 });
    expect(guestLook("guest-lu")).toEqual({ animal: "cat", tone: 5 });
  });

  it("is already in the draft the one the guest is recorded with", () => {
    const id = "5b0c1d52-7a0e-4a53-9a55-0c8d9d1c2e10";
    expect(guestLook(draftGuestId(id))).toEqual({ animal: "kiskadee", tone: 7 });
  });

  it("reaches every animal in every color", () => {
    const looks = Array.from({ length: 10_000 }, newId).map(guestLook);
    expect(new Set(looks.map(({ animal, tone }) => `${animal} ${tone}`)).size).toBe(192);
  });
});

describe("a new guest", () => {
  it("gets an animal nobody around has, until all of them are taken", () => {
    const ids: string[] = [];
    for (let count = 0; count < 24; count += 1) ids.push(newGuestId(ids, newId));
    expect(new Set(ids.map((id) => guestLook(id).animal)).size).toBe(24);
    expect(newGuestId(ids, () => "one-more")).toBe("one-more");
  });

  it("keeps the look they had in a room", () => {
    expect(guestLook(guestIdWithLook({ animal: "toucan", tone: 3 }, newId))).toEqual({ animal: "toucan", tone: 3 });
  });
});

describe("the people of a room", () => {
  const seats = (length: number) => Array.from({ length }, newId);

  it("never share an animal, and nobody changes when somebody else comes in", () => {
    const ids = seats(24);
    const everyone = distinctAnimals(ids);
    expect(new Set(everyone.values()).size).toBe(24);
    expect([...distinctAnimals(ids.slice(0, 10))]).toEqual([...everyone].slice(0, 10));
  });

  it("change only the animals a guest of the group already has, for ones nobody else has", () => {
    const ids = seats(6);
    const inRoom = distinctAnimals(ids);
    const groupGuests = [ids[1], ids[4]].map((id) =>
      guestIdWithLook({ animal: inRoom.get(id) ?? "bee", tone: 0 }, newId),
    );
    const inGroup = animalsInGroup(ids, groupGuests);
    for (const id of [ids[0], ids[2], ids[3], ids[5]]) expect(inGroup.get(id)).toBe(inRoom.get(id));
    const everybody = [...inGroup.values(), ...groupGuests.map((id) => guestLook(id).animal)];
    expect(new Set(everybody).size).toBe(8);
  });

  it("get different animals when two of them have to change", () => {
    const withAnimal = (animal: (typeof GUEST_ANIMALS)[number]) => guestIdWithLook({ animal, tone: 0 }, newId);
    const [first, second] = GUEST_ANIMALS;
    const ids = [withAnimal(first), withAnimal(second)];
    const inGroup = animalsInGroup(ids, [withAnimal(first), withAnimal(second)]);
    expect([...inGroup.values()]).toEqual([GUEST_ANIMALS[2], GUEST_ANIMALS[3]]);
  });

  it("repeat an animal only when there are more people than animals", () => {
    const animals = distinctAnimals(seats(27));
    expect(animals.size).toBe(27);
    expect(new Set(animals.values()).size).toBe(24);
  });
});

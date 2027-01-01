import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { distinctAnimals, draftGuestId, GUEST_ANIMALS, guestIdWithLook, guestLook, newGuestId } from "./guest-look";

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

  it("repeat an animal only when there are more people than animals", () => {
    const animals = distinctAnimals(seats(27));
    expect(animals.size).toBe(27);
    expect(new Set(animals.values()).size).toBe(24);
  });
});

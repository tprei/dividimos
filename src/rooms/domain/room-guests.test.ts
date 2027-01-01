import { describe, expect, it } from "vitest";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { RoomParticipant } from "@/rooms/domain/room";
import { namedMember } from "@/test/store-fixtures";
import { recordedNameOf, roomGuestsOf, type RoomGroup, type RoomGuestPick, type RoomGuestPicks } from "./room-guests";

const groupGuest = (id: string, displayName: string): GroupGuest => ({
  id,
  displayName,
  expenseId: "boat",
  billCount: 1,
});
const joao = groupGuest("guest-joao", "João");
const bia = groupGuest("guest-bia", "Bia");

const groupWith = (guests: GroupGuest[]): RoomGroup => ({
  guests,
  members: [namedMember("marina", "accepted", "Marina Costa")],
  formerMembers: [],
  formerGuests: [],
});
/** João made an account and claimed his place, so the group knows him as a member. */
const joaoClaimed: RoomGroup = {
  ...groupWith([bia]),
  members: [namedMember("marina", "accepted", "Marina Costa"), namedMember("user-joao", "accepted", "João Prado")],
  formerGuests: [{ id: joao.id, displayName: joao.displayName, claimedBy: "user-joao" }],
};

const person = (id: string, displayName: string, isGuest = true): RoomParticipant => ({
  id,
  ordinal: 0,
  displayName,
  avatarUrl: null,
  isGuest,
  removed: false,
  erased: false,
  done: false,
});

const pickOf = ({ id }: GroupGuest, claimed = false): RoomGuestPick => ({ guestId: id, claimed });

function guestsIn(names: Record<string, string>, group: RoomGroup | null, picks: RoomGuestPicks = new Map()) {
  const participants = [
    person("host", "Marina", false),
    ...Object.entries(names).map(([id, name]) => person(id, name)),
  ];
  const routes = participants.map(({ id }) => ({ roomParticipantId: id, userId: id === "host" ? "marina" : null }));
  return roomGuestsOf({ participants, routes, group }, picks);
}

const placesOf = (...input: Parameters<typeof guestsIn>) =>
  Object.fromEntries(
    guestsIn(...input).map(({ participantId, place }) => [
      participantId,
      place.kind === "known" ? { guest: place.guest.id, account: place.claimer?.id ?? null } : place.kind,
    ]),
  );
const namesOf = (...input: Parameters<typeof guestsIn>) => guestsIn(...input).map(recordedNameOf);
const choicesOf = (...input: Parameters<typeof guestsIn>) =>
  guestsIn(...input).map(({ choices }) => choices.map(({ guest, claimer }) => claimer?.id ?? guest.id));

describe("who somebody of the room is in the group", () => {
  it("is somebody new until the host picks a guest, also when the group has one called the same", () => {
    expect(placesOf({ a: " joao", b: "Léo" }, groupWith([joao, bia]))).toEqual({ a: "new", b: "new" });
    expect(placesOf({ a: "João" }, joaoClaimed)).toEqual({ a: "new" });
    expect(placesOf({ a: "João" }, null)).toEqual({ a: "new" });
  });

  it("is the guest the host picked, whatever either of them is called", () => {
    const picks = new Map([["b", pickOf(bia)]]);
    expect(placesOf({ a: "João", b: "Léo" }, groupWith([joao, bia]), picks)).toEqual({
      a: "new",
      b: { guest: bia.id, account: null },
    });
  });

  it("can be any guest of the group, except one who is somebody else of the room", () => {
    const names = { a: "João", b: "Zeca" };
    expect(choicesOf(names, groupWith([joao, bia]))).toEqual([
      [joao.id, bia.id],
      [joao.id, bia.id],
    ]);
    expect(choicesOf(names, groupWith([joao, bia]), new Map([["a", pickOf(joao)]]))).toEqual([
      [joao.id, bia.id],
      [bia.id],
    ]);
    expect(choicesOf(names, joaoClaimed)).toEqual([[bia.id], [bia.id]]);
  });

  it("is asked again, only for that person, when the picked guest makes an account", () => {
    const names = { a: "João", b: "Léo" };
    const picks = new Map([
      ["a", pickOf(joao)],
      ["b", pickOf(bia)],
    ]);
    expect(placesOf(names, joaoClaimed, picks)).toEqual({ a: "asked", b: { guest: bia.id, account: null } });
    expect(choicesOf(names, joaoClaimed, picks)).toEqual([["user-joao"], [bia.id]]);

    const confirmed = new Map(picks).set("a", pickOf(joao, true));
    expect(placesOf(names, joaoClaimed, confirmed)).toMatchObject({ a: { guest: joao.id, account: "user-joao" } });
    const toldApart = new Map<string, RoomGuestPick>(picks).set("a", null);
    expect(placesOf(names, joaoClaimed, toldApart)).toMatchObject({ a: "new" });
  });

  it("is asked again when the picked guest is gone, or is already on the bill by account", () => {
    const picked = new Map([["a", pickOf(joao)]]);
    expect(placesOf({ a: "Jô" }, groupWith([bia]), picked)).toEqual({ a: "asked" });

    const participants = [person("a", "Jô"), person("b", "João", false)];
    const routes = [
      { roomParticipantId: "a", userId: null },
      { roomParticipantId: "b", userId: "user-joao" },
    ];
    expect(roomGuestsOf({ participants, routes, group: joaoClaimed }, picked)).toMatchObject([
      { participantId: "a", place: { kind: "asked" }, choices: [{ guest: { id: bia.id } }] },
    ]);
  });
});

describe("what the bill calls them", () => {
  it("numbers whoever is new when the group, or the room, already has somebody called that", () => {
    expect(namesOf({ a: "joão", b: "João", c: "Léo" }, groupWith([joao]))).toEqual(["joão 2", "João 3", "Léo"]);
    expect(namesOf({ a: "Ana", b: "Ana" }, null)).toEqual(["Ana", "Ana 2"]);
  });

  it("keeps the name a picked guest has in the group", () => {
    const names = { a: "Jô", b: "João" };
    const [picked, other] = guestsIn(names, groupWith([joao]), new Map([["a", pickOf(joao)]]));
    expect(recordedNameOf(picked)).toBe("João");
    expect(picked.newName).toBe("Jô");
    expect(recordedNameOf(other)).toBe("João 2");
  });
});

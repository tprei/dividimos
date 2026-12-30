import { describe, expect, it } from "vitest";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { RoomParticipant } from "@/rooms/domain/room";
import { roomGuestsOf, withRoomGuestPick, type RoomGuestPicks } from "./room-guests";

const groupGuest = (id: string, displayName: string): GroupGuest => ({ id, displayName, expenseId: "boat", billCount: 1 });
const joao = groupGuest("guest-joao", "João");
const bia = groupGuest("guest-bia", "Bia");

const person = (id: string, displayName: string, isGuest = true): RoomParticipant => ({
  id, ordinal: 0, displayName, avatarUrl: null, isGuest, removed: false, erased: false, done: false,
});

function matched(names: Record<string, string>, groupGuests: GroupGuest[], picks: RoomGuestPicks = new Map()) {
  const participants = [person("host", "Marina", false), ...Object.entries(names).map(([id, name]) => person(id, name))];
  const routes = participants.map(({ id }) => ({ roomParticipantId: id, userId: id === "host" ? "marina" : null }));
  return Object.fromEntries(roomGuestsOf({ participants, routes, groupGuests }, picks)
    .map(({ participantId, groupGuest: known }) => [participantId, known?.id ?? null]));
}

describe("who of the room is already a guest of the group", () => {
  it("is whoever typed the name of one", () => {
    expect(matched({ a: " joao", b: "Léo" }, [joao, bia])).toEqual({ a: joao.id, b: null });
  });

  it("is left for the host to say when two people have the name", () => {
    expect(matched({ a: "João", b: "joão" }, [joao])).toEqual({ a: null, b: null });
    expect(matched({ a: "João" }, [joao, groupGuest("guest-joao-2", "Joao")])).toEqual({ a: null });
  });

  it("follows the host, who can also say that somebody is new", () => {
    expect(matched({ a: "João", b: "Léo" }, [joao, bia], new Map([["a", null], ["b", bia.id]]))).toEqual({ a: null, b: bia.id });
  });

  it("is only one person, so picking somebody else frees whoever had the name", () => {
    expect(matched({ a: "João", b: "Jão" }, [joao], new Map([["b", joao.id]]))).toEqual({ a: null, b: joao.id });
    const both = withRoomGuestPick(withRoomGuestPick(new Map(), "a", joao.id), "b", joao.id);
    expect(matched({ a: "Jô", b: "Jão" }, [joao], both)).toEqual({ a: null, b: joao.id });
  });

  it("leaves out whoever goes on the bill by account", () => {
    const participants = [person("a", "João"), person("b", "Bia", false)];
    const routes = [{ roomParticipantId: "a", userId: "joao" }, { roomParticipantId: "b", userId: null }];
    expect(roomGuestsOf({ participants, routes, groupGuests: [joao, bia] }, new Map())).toEqual([]);
  });

  it("forgets a pick whose guest is gone, as when they claimed their place", () => {
    expect(matched({ a: "Jô" }, [bia], new Map([["a", joao.id]]))).toEqual({ a: null });
  });
});

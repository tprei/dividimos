import { describe, expect, it } from "vitest";
import type { RoomParticipant } from "@/rooms/domain/room";
import { joinedByRecording } from "@/rooms/domain/room-joiners";

function person(id: string, ordinal: number, displayName: string, overrides: Partial<RoomParticipant> = {}): RoomParticipant {
  return {
    id,
    ordinal,
    displayName,
    avatarUrl: null,
    isGuest: false,
    erased: false,
    removed: false,
    done: false,
    ...overrides,
  };
}

const room = {
  selfParticipantId: "p-host",
  participants: [
    person("p-host", 0, "Marina Prado"),
    person("p-caio", 1, "Caio Nunes"),
    person("p-rafa", 2, "Rafa Moreira"),
    person("p-guest", 3, "Tio Beto", { isGuest: true }),
    person("p-gone", 4, "Duda Lins", { removed: true }),
  ],
};
const routes = [
  { roomParticipantId: "p-host", userId: "u-host" },
  { roomParticipantId: "p-caio", userId: "u-caio" },
  { roomParticipantId: "p-rafa", userId: "u-rafa" },
  { roomParticipantId: "p-guest", userId: null },
  { roomParticipantId: "p-gone", userId: "u-gone" },
];

describe("joinedByRecording", () => {
  it("names only the signed-in people who aren't members yet", () => {
    expect(joinedByRecording({ room, routes, acceptedIds: ["u-host", "u-caio"] })).toEqual(["Rafa Moreira"]);
  });

  it("names every signed-in person but the host for a new group", () => {
    expect(joinedByRecording({ room, routes, acceptedIds: [] })).toEqual(["Caio Nunes", "Rafa Moreira"]);
  });
});

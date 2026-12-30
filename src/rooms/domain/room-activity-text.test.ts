import { describe, expect, it } from "vitest";
import type { RoomItem, RoomParticipant } from "@/rooms/domain/room";
import { roomActivityText } from "@/rooms/domain/room-activity-text";

const participants: RoomParticipant[] = [
  {
    id: "a",
    ordinal: 0,
    displayName: "Ana",
    avatarUrl: null,
    isGuest: false,
    removed: false,
    erased: false,
    done: false,
  },
  {
    id: "b",
    ordinal: 1,
    displayName: "Bia",
    avatarUrl: null,
    isGuest: true,
    removed: false,
    erased: false,
    done: false,
  },
  {
    id: "c",
    ordinal: 2,
    displayName: "Caio",
    avatarUrl: null,
    isGuest: true,
    removed: false,
    erased: false,
    done: false,
  },
];
const items: RoomItem[] = [
  {
    id: "item-1",
    ordinal: 0,
    revision: 2,
    description: "Batata",
    quantityMilliunits: 3_000,
    unitPriceCents: 100,
    totalPriceCents: 300,
    splitMode: "per_unit",
  },
];
const stamp = { revision: 2, observedAt: 1 };

function claims(...changes: Array<{ participantId: string; beforeTicks: number; afterTicks: number }>) {
  return { ...stamp, kind: "claims" as const, changes: changes.map((change) => ({ itemId: "item-1", ...change })) };
}

function text(activity: Parameters<typeof roomActivityText>[0], viewer = "c") {
  return roomActivityText(activity, participants, items, viewer);
}

describe("roomActivityText", () => {
  it("distinguishes additions, reductions, undo, and multi-person changes", () => {
    expect(text(claims({ participantId: "a", beforeTicks: 0, afterTicks: 120_000 }))).toBe("Ana pegou Batata, 1 de 3");
    expect(text(claims({ participantId: "a", beforeTicks: 240_000, afterTicks: 120_000 }))).toBe(
      "Ana mudou Batata, 1 de 3",
    );
    expect(text(claims({ participantId: "a", beforeTicks: 120_000, afterTicks: 0 }))).toBe("Ana desfez Batata");
    expect(
      text(
        claims(
          { participantId: "a", beforeTicks: 0, afterTicks: 1 },
          { participantId: "b", beforeTicks: 0, afterTicks: 1 },
        ),
      ),
    ).toBe("2 escolhas mudaram");
  });

  it("summarizes one, two, and larger join bursts", () => {
    const joined = (participantIds: string[]) =>
      text({ ...stamp, kind: "joined", participantIds, burstStartedAt: 1 }, "x");
    expect(joined(["a"])).toBe("Ana entrou");
    expect(joined(["a", "b"])).toBe("Ana e Bia entraram");
    expect(joined(["a", "b", "c"])).toBe("Ana, Bia e mais 1 entraram");
  });

  it("names removal and lifecycle changes", () => {
    expect(text({ ...stamp, kind: "removed", participantIds: ["b"] })).toBe("Bia saiu da sala");
    expect(text({ ...stamp, kind: "status", status: "closed" })).toBe("Sala encerrada");
    expect(text({ ...stamp, kind: "updated" })).toBe("Sala atualizada");
  });

  it("says Você for the viewer", () => {
    expect(text(claims({ participantId: "a", beforeTicks: 0, afterTicks: 120_000 }), "a")).toBe(
      "Você pegou Batata, 1 de 3",
    );
    expect(text({ ...stamp, kind: "joined", participantIds: ["a", "b"], burstStartedAt: 1 }, "a")).toBe(
      "Você e Bia entraram",
    );
  });

  it("announces one join on a shared item, not the shares it rebalanced", () => {
    const activity = claims(
      { participantId: "a", beforeTicks: 120_000, afterTicks: 60_000 },
      { participantId: "b", beforeTicks: 0, afterTicks: 60_000 },
    );
    const shared = [{ ...items[0], quantityMilliunits: 1_000, splitMode: "shared" as const }];

    expect(roomActivityText(activity, participants, shared, "c")).toBe("Bia pegou Batata");
  });
});

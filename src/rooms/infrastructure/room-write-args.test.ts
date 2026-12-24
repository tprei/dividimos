import { describe, expect, it } from "vitest";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import { keyedRoomArgs, type KeyedRoomTransport } from "./room-write-args";

describe("keyedRoomArgs", () => {
  it("sends each item's split mode with its ordinal, in ordinal order", () => {
    const input: CreateAssignmentRoomInput = {
      groupTarget: { kind: "new", name: "Mercado" },
      header: {
        title: "Mercado",
        occurredOn: "2026-12-20",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
      },
      items: [
        { description: "Pizza", quantityMilliunits: 1_000, unitPriceCents: 6_000, totalPriceCents: 6_000, splitMode: "per_unit" },
        { description: "Refrigerante", quantityMilliunits: 2_000, unitPriceCents: 500, totalPriceCents: 1_000, splitMode: "shared" },
        { description: "Sobremesa", quantityMilliunits: 1_000, unitPriceCents: 3_000, totalPriceCents: 3_000, splitMode: "per_unit" },
      ],
      participants: [{ id: "participant-host", displayName: "Ana", userId: "user-host" }],
    };
    const transport: KeyedRoomTransport = {
      roomId: "room-1",
      joinToken: "armj1_token",
      ownerKeyCt: new Uint8Array([9]),
      groupRoomKey: null,
      draft: {
        headerCt: new Uint8Array([1]),
        summaryCt: new Uint8Array([2]),
        items: [
          { id: "item-0", ordinal: 0, quantityMilliunits: 1_000, ct: new Uint8Array([16]) },
          { id: "item-1", ordinal: 1, quantityMilliunits: 2_000, ct: new Uint8Array([17]) },
          { id: "item-2", ordinal: 2, quantityMilliunits: 1_000, ct: new Uint8Array([18]) },
        ],
        people: [{ id: "participant-host", ct: new Uint8Array([19]) }],
      },
    };

    expect(keyedRoomArgs(input, transport).p_items).toEqual([
      { id: "item-0", ordinal: 0, quantityMilliunits: 1_000, ct: "\\x10", splitMode: "per_unit" },
      { id: "item-1", ordinal: 1, quantityMilliunits: 2_000, ct: "\\x11", splitMode: "shared" },
      { id: "item-2", ordinal: 2, quantityMilliunits: 1_000, ct: "\\x12", splitMode: "per_unit" },
    ]);
  });
});

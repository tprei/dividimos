import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import type { CreateRoomInput } from "../domain/room";
import { openRoomHeader } from "./room-draft-format";
import { keyedRoomArgs, sealCreateRoomDraft, type KeyedRoomTransport } from "./room-write-args";

describe("sealCreateRoomDraft", () => {
  it.each([
    { discountCents: 0, stored: { v: 1 } },
    { discountCents: 2500, stored: { v: 2, discountCents: 2500 } },
  ])("stores a discount of $discountCents cents as $stored", async ({ discountCents, stored }) => {
    const roomId = "7e0d2e10-6a41-4c08-9de2-6b8f6a4c9b31";
    const roomKey = generateSymmetricKeyBytes();
    const sealed = await sealCreateRoomDraft(
      {
        groupTarget: { kind: "new", name: "Almoço" },
        header: {
          title: "Entrega",
          occurredOn: "2026-12-29",
          serviceFeeBasisPoints: 0,
          fixedFeeCents: 199,
          discountCents,
        },
        items: [
          {
            description: "Feijoada",
            quantityMilliunits: 1_000,
            unitPriceCents: 4_500,
            totalPriceCents: 4_500,
            splitMode: "shared",
          },
        ],
        participants: [{ id: "1b3f9a02-77c4-4a5e-8a30-2f5b1c6d9e40", displayName: "Ana", userId: "user-host" }],
      },
      roomId,
      roomKey,
    );
    expect(await openRoomHeader({ roomId, key: await importAeadKey(roomKey), ct: sealed.headerCt })).toEqual({
      title: "Entrega",
      occurredOn: "2026-12-29",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 199,
      newGroupName: "Almoço",
      ...stored,
    });
  });
});

describe("keyedRoomArgs", () => {
  it("sends each item's split mode with its ordinal, in ordinal order", () => {
    const input: CreateRoomInput = {
      groupTarget: { kind: "new", name: "Mercado" },
      header: {
        title: "Mercado",
        occurredOn: "2026-12-20",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Pizza",
          quantityMilliunits: 1_000,
          unitPriceCents: 6_000,
          totalPriceCents: 6_000,
          splitMode: "per_unit",
        },
        {
          description: "Refrigerante",
          quantityMilliunits: 2_000,
          unitPriceCents: 500,
          totalPriceCents: 1_000,
          splitMode: "shared",
        },
        {
          description: "Sobremesa",
          quantityMilliunits: 1_000,
          unitPriceCents: 3_000,
          totalPriceCents: 3_000,
          splitMode: "per_unit",
        },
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

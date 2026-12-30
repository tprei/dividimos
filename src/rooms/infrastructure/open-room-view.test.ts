import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import {
  sealRoomDraft,
  type RoomHeader,
  type RoomHeaderV1,
  type RoomItemV1,
  type RoomPersonV1,
  type SealedRoomDraft,
} from "@/rooms/infrastructure/room-draft-format";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "./open-room-view";

const ROOM_ID = "7e0d2e10-6a41-4c08-9de2-6b8f6a4c9b31";
const HOST_SLOT = "1b3f9a02-77c4-4a5e-8a30-2f5b1c6d9e40";
const GUEST_SLOT = "2c4a0b13-88d5-4b6f-9b41-3a6c2d7e0f51";
const ITEM_ID = "3d5b1c24-99e6-4c7a-9a52-4b7d3e8f1a62";

const HEADER: RoomHeaderV1 = {
  v: 1,
  title: "Churrasco",
  occurredOn: "2026-02-14",
  serviceFeeBasisPoints: 1000,
  fixedFeeCents: 500,
  newGroupName: null,
};
const ITEM: RoomItemV1 & { id: string; ordinal: number } = {
  id: ITEM_ID,
  ordinal: 0,
  v: 1,
  description: "Picanha",
  quantityMilliunits: 1000,
  unitPriceCents: 5000,
  totalPriceCents: 5000,
  icon: null,
};
const PEOPLE: (RoomPersonV1 & { id: string })[] = [
  { id: HOST_SLOT, v: 1, displayName: "Ana", avatarUrl: null },
  { id: GUEST_SLOT, v: 1, displayName: "Bruno", avatarUrl: null },
];

async function sealRoom(header: RoomHeader = HEADER): Promise<{ key: CryptoKey; sealed: SealedRoomDraft }> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const sealed = await sealRoomDraft({ roomId: ROOM_ID, key, header, items: [ITEM], people: PEOPLE });
  return { key, sealed };
}

function participantViewWire(
  sealed: SealedRoomDraft,
  item: { splitMode: "per_unit" | "shared" },
  host: { done: boolean },
): Record<string, unknown> {
  return {
    role: "participant",
    room: {
      id: ROOM_ID,
      revision: 1,
      status: "open",
      headerCt: toPgBytea(sealed.headerCt),
      summaryCt: toPgBytea(sealed.summaryCt),
      selfParticipantId: HOST_SLOT,
      items: sealed.items.map((row) => ({
        id: row.id,
        ordinal: row.ordinal,
        revision: 1,
        quantityMilliunits: row.quantityMilliunits,
        ct: toPgBytea(row.ct),
        ...item,
      })),
      participants: sealed.people.map((row, ordinal) => ({
        id: row.id,
        ordinal,
        isGuest: row.id === GUEST_SLOT,
        removed: false,
        erased: false,
        done: false,
        personCt: toPgBytea(row.ct),
        ...(row.id === HOST_SLOT ? host : {}),
      })),
      claims: [],
      topic: null,
    },
  };
}

function decodeParticipantView(wire: Record<string, unknown>): SealedRoomView {
  const decoded = decodeSealedRoomView(wire);
  if (!decoded.ok) throw new Error("participant view rejected");
  return decoded.value;
}

describe("openSealedRoomView discount", () => {
  it.each([
    { header: HEADER, discountCents: 0, totalCents: 6000 },
    { header: { ...HEADER, v: 2 as const, discountCents: 1000 }, discountCents: 1000, totalCents: 5000 },
  ])("opens a room with a discount of $discountCents cents", async ({ header, discountCents, totalCents }) => {
    const { key, sealed } = await sealRoom(header);
    const wire = participantViewWire(sealed, { splitMode: "shared" }, { done: false });
    const { room } = await openSealedRoomView(decodeParticipantView(wire), key);
    expect(room).toMatchObject({ discountCents, totalCents });
  });
});

describe("openSealedRoomView split mode and done", () => {
  it("opens a per_unit item and participants who are not done", async () => {
    const { key, sealed } = await sealRoom();
    const wire = participantViewWire(sealed, { splitMode: "per_unit" }, { done: false });
    const view = await openSealedRoomView(decodeParticipantView(wire), key);
    expect(view.role).toBe("participant");
    expect(view.room.items.map((item) => item.splitMode)).toEqual(["per_unit"]);
    expect(view.room.participants.map((participant) => participant.done)).toEqual([false, false]);
  });

  it("opens splitMode shared and done true for the marked participant only", async () => {
    const { key, sealed } = await sealRoom();
    const wire = participantViewWire(sealed, { splitMode: "shared" }, { done: true });
    const view = await openSealedRoomView(decodeParticipantView(wire), key);
    expect(view.role).toBe("participant");
    expect(view.room.items.map((item) => item.splitMode)).toEqual(["shared"]);
    expect(view.room.participants.map((participant) => participant.done)).toEqual([true, false]);
  });
});

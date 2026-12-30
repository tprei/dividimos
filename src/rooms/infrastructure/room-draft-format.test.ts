import { describe, expect, it } from "vitest";
import { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  openRoomHeader,
  openRoomItem,
  openRoomPerson,
  openRoomSummary,
  sealRoomDraft,
  sealRoomPerson,
  type RoomHeaderV1,
  type RoomHeaderV2,
  type RoomItemV1,
  type RoomPersonV1,
} from "./room-draft-format";

const ROOM_ID = "7e0d2e10-6a41-4c08-9de2-6b8f6a4c9b31";
const OTHER_ROOM_ID = "8f1e3f21-7b52-4d19-8ef3-7c9a7b5d0c42";
const HOST_SLOT = "1b3f9a02-77c4-4a5e-8a30-2f5b1c6d9e40";
const GUEST_SLOT = "2c4a0b13-88d5-4b6f-9b41-3a6c2d7e0f51";
const ITEM_A = "3d5b1c24-99e6-4c7a-9a52-4b7d3e8f1a62";
const ITEM_B = "4e6c2d35-aaf7-4d8b-ab63-5c8e4f9a2b73";
const HEADER_AAD = encodeFields("room-draft-header", [ROOM_ID]);

const HEADER: RoomHeaderV1 = {
  v: 1,
  title: "Churrasco",
  occurredOn: "2026-02-14",
  serviceFeeBasisPoints: 1000,
  fixedFeeCents: 500,
  newGroupName: null,
};

function baseItems(): (RoomItemV1 & { id: string; ordinal: number })[] {
  return [
    {
      id: ITEM_A,
      ordinal: 0,
      v: 1,
      description: "Picanha",
      quantityMilliunits: 1500,
      unitPriceCents: 12000,
      totalPriceCents: 18000,
      icon: "meat",
    },
    {
      id: ITEM_B,
      ordinal: 1,
      v: 1,
      description: "Carvão",
      quantityMilliunits: 2000,
      unitPriceCents: 950,
      totalPriceCents: 1900,
      icon: null,
    },
  ];
}

function basePeople(): (RoomPersonV1 & { id: string })[] {
  return [
    { id: HOST_SLOT, v: 1, displayName: "Ana", avatarUrl: null },
    { id: GUEST_SLOT, v: 1, displayName: "Bruno", avatarUrl: "https://lh3.googleusercontent.com/avatar/bruno" },
  ];
}

const DISCOUNTED: RoomHeaderV2 = { ...HEADER, v: 2, discountCents: 2500 };
const DISCOUNTED_JSON =
  '{"v":2,"title":"Churrasco","occurredOn":"2026-02-14","serviceFeeBasisPoints":1000,"fixedFeeCents":500,' +
  '"discountCents":2500,"newGroupName":null}';

type SealInput = Parameters<typeof sealRoomDraft>[0];
type DraftFixture = Omit<SealInput, "key" | "items" | "people"> & { items: unknown[]; people: unknown[] };

function draft(
  overrides: { header?: Partial<RoomHeaderV1>; items?: unknown[]; people?: unknown[] } = {},
): DraftFixture {
  return {
    roomId: ROOM_ID,
    header: { ...HEADER, ...overrides.header },
    items: overrides.items ?? baseItems(),
    people: overrides.people ?? basePeople(),
  };
}

function slotUuid(n: number): string {
  return `00000000-4000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function itemRow(n: number): RoomItemV1 & { id: string; ordinal: number } {
  return {
    id: slotUuid(n),
    ordinal: n,
    v: 1,
    description: "Refri",
    quantityMilliunits: 1000,
    unitPriceCents: 500,
    totalPriceCents: 500,
    icon: null,
  };
}

function personRow(n: number): RoomPersonV1 & { id: string } {
  return { id: slotUuid(n), v: 1, displayName: `Pessoa ${n}`, avatarUrl: null };
}

async function rejectsSeal(fixture: DraftFixture): Promise<void> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  await expect(sealRoomDraft({ ...fixture, key } as SealInput)).rejects.toThrow(CryptoError);
}

async function sealedBase() {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const out = await sealRoomDraft({
    roomId: ROOM_ID,
    key,
    header: { ...HEADER },
    items: baseItems(),
    people: basePeople(),
  });
  return { key, out };
}

describe("sealRoomDraft", () => {
  it("round-trips every capsule with the independently computed summary total", async () => {
    const { key, out } = await sealedBase();
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: out.headerCt })).resolves.toEqual(HEADER);
    await expect(
      openRoomItem({ roomId: ROOM_ID, itemId: ITEM_A, ordinal: 0, quantityMilliunits: 1500, key, ct: out.items[0].ct }),
    ).resolves.toEqual({
      v: 1,
      description: "Picanha",
      quantityMilliunits: 1500,
      unitPriceCents: 12000,
      totalPriceCents: 18000,
      icon: "meat",
    });
    await expect(openRoomPerson({ roomId: ROOM_ID, slotId: GUEST_SLOT, key, ct: out.people[1].ct })).resolves.toEqual({
      v: 1,
      displayName: "Bruno",
      avatarUrl: "https://lh3.googleusercontent.com/avatar/bruno",
    });
    expect(out.items.map((row) => [row.id, row.ordinal, row.quantityMilliunits])).toEqual([
      [ITEM_A, 0, 1500],
      [ITEM_B, 1, 2000],
    ]);
    expect(out.people.map((row) => row.id)).toEqual([HOST_SLOT, GUEST_SLOT]);
    for (const ct of [
      out.headerCt,
      out.summaryCt,
      ...out.items.map((row) => row.ct),
      ...out.people.map((row) => row.ct),
    ]) {
      expect(ct.length).toBeLessThanOrEqual(2048);
    }
    await expect(openRoomSummary({ roomId: ROOM_ID, key, ct: out.summaryCt })).resolves.toEqual({
      v: 1,
      title: "Churrasco",
      occurredOn: "2026-02-14",
      totalCents: 22_390,
    });
  });

  it("rejects empty, oversized or repeated rosters and non-canonical ordinals", async () => {
    await rejectsSeal(draft({ items: [] }));
    await rejectsSeal(draft({ people: [] }));
    await rejectsSeal(draft({ items: Array.from({ length: 101 }, (_, n) => itemRow(n)) }));
    await rejectsSeal(draft({ people: Array.from({ length: 51 }, (_, n) => personRow(n)) }));
    const repeatedItems = baseItems();
    repeatedItems[1] = { ...repeatedItems[1], id: ITEM_A };
    await rejectsSeal(draft({ items: repeatedItems }));
    const repeatedPeople = basePeople();
    repeatedPeople[1] = { ...repeatedPeople[1], id: HOST_SLOT };
    await rejectsSeal(draft({ people: repeatedPeople }));
    const unordered = baseItems();
    unordered[0] = { ...unordered[0], ordinal: 1 };
    unordered[1] = { ...unordered[1], ordinal: 0 };
    await rejectsSeal(draft({ items: unordered }));
    await rejectsSeal(draft({ items: [{ ...itemRow(0), id: "not-a-uuid" }] }));
    await rejectsSeal(draft({ people: [{ ...personRow(0), id: "not-a-uuid" }] }));
  });

  it("enforces the exact receipt money bounds", async () => {
    for (const bps of [10001, -1, 1.5]) await rejectsSeal(draft({ header: { ...HEADER, serviceFeeBasisPoints: bps } }));
    for (const fixed of [-1, 100000000, 1.5]) await rejectsSeal(draft({ header: { ...HEADER, fixedFeeCents: fixed } }));
    for (const quantity of [0, 1000000000, 1.5])
      await rejectsSeal(draft({ items: [{ ...itemRow(0), quantityMilliunits: quantity }] }));
    for (const total of [501, 0]) await rejectsSeal(draft({ items: [{ ...itemRow(0), totalPriceCents: total }] }));
    await rejectsSeal(draft({ items: [{ ...itemRow(0), unitPriceCents: 100000000 }] }));
    const freeItem = {
      id: ITEM_A,
      ordinal: 0,
      v: 1,
      description: "Gelo",
      quantityMilliunits: 1000,
      unitPriceCents: 0,
      totalPriceCents: 0,
      icon: null,
    };
    await rejectsSeal(draft({ header: { ...HEADER, fixedFeeCents: 0 }, items: [freeItem] }));
    const maxItem: RoomItemV1 & { id: string; ordinal: number } = {
      id: ITEM_A,
      ordinal: 0,
      v: 1,
      description: "Picanha",
      quantityMilliunits: 1000,
      unitPriceCents: 99999999,
      totalPriceCents: 99999999,
      icon: null,
    };
    await rejectsSeal(draft({ header: { ...HEADER, serviceFeeBasisPoints: 1, fixedFeeCents: 0 }, items: [maxItem] }));
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const out = await sealRoomDraft({
      roomId: ROOM_ID,
      key,
      header: { ...HEADER, serviceFeeBasisPoints: 0, fixedFeeCents: 0 },
      items: [maxItem],
      people: basePeople(),
    });
    await expect(openRoomSummary({ roomId: ROOM_ID, key, ct: out.summaryCt })).resolves.toEqual({
      v: 1,
      title: "Churrasco",
      occurredOn: "2026-02-14",
      totalCents: 99999999,
    });
  });
});

describe("canonical field rejection", () => {
  it("bounds and fatal-decodes header text", async () => {
    for (const title of ["   ", "Á".repeat(161), "Churras\uD800co"])
      await rejectsSeal(draft({ header: { ...HEADER, title } }));
    for (const day of ["2026-02-30", "2026-2-14", "20260214"])
      await rejectsSeal(draft({ header: { ...HEADER, occurredOn: day } }));
    for (const name of ["", "x".repeat(81), "Comemora\u{D800}ção"])
      await rejectsSeal(draft({ header: { ...HEADER, newGroupName: name } }));
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const out = await sealRoomDraft({
      roomId: ROOM_ID,
      key,
      header: { ...HEADER, title: "  Churrasco  " },
      items: baseItems(),
      people: basePeople(),
    });
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: out.headerCt })).resolves.toEqual({
      ...HEADER,
      title: "  Churrasco  ",
    });
  });

  it("bounds item, person and avatar text", async () => {
    for (const description of ["", "Á".repeat(241)])
      await rejectsSeal(draft({ items: [{ ...itemRow(0), description }] }));
    for (const icon of ["PIZZA", 7]) await rejectsSeal(draft({ items: [{ ...itemRow(0), icon }] }));
    for (const displayName of ["  ", "Á".repeat(81)])
      await rejectsSeal(draft({ people: [{ ...personRow(0), displayName }] }));
    for (const avatarUrl of ["", "a".repeat(2049), "https://cdn.example/\uD800"]) {
      await rejectsSeal(draft({ people: [{ ...personRow(0), avatarUrl }] }));
    }
  });
});

describe("scope binding and tampering", () => {
  it("rejects swapped, tampered, truncated, oversized and wrong-key capsules", async () => {
    const { key, out } = await sealedBase();
    const swapped = [
      openRoomHeader({ roomId: OTHER_ROOM_ID, key, ct: out.headerCt }),
      openRoomSummary({ roomId: ROOM_ID, key, ct: out.headerCt }),
      openRoomHeader({ roomId: ROOM_ID, key, ct: out.summaryCt }),
      openRoomItem({ roomId: ROOM_ID, itemId: ITEM_A, ordinal: 1, quantityMilliunits: 1500, key, ct: out.items[0].ct }),
      openRoomItem({ roomId: ROOM_ID, itemId: ITEM_B, ordinal: 0, quantityMilliunits: 1500, key, ct: out.items[0].ct }),
      openRoomItem({ roomId: ROOM_ID, itemId: ITEM_A, ordinal: 0, quantityMilliunits: 1501, key, ct: out.items[0].ct }),
      openRoomPerson({ roomId: ROOM_ID, slotId: HOST_SLOT, key, ct: out.people[1].ct }),
    ];
    await Promise.all(swapped.map((promise) => expect(promise).rejects.toMatchObject({ code: "decrypt_failed" })));
    const flipped = Uint8Array.from(out.headerCt);
    flipped[flipped.length - 1] ^= 0x01;
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: flipped })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: out.headerCt.slice(0, 20) })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    const otherKey = await importAeadKey(generateSymmetricKeyBytes());
    await expect(openRoomHeader({ roomId: ROOM_ID, key: otherKey, ct: out.headerCt })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: new Uint8Array(2049) })).rejects.toMatchObject({
      code: "malformed",
    });
  });
});

describe("hardened capsule decode", () => {
  async function resealHeader(key: CryptoKey, json: string): Promise<Uint8Array> {
    return aeadSeal(key, utf8(json), HEADER_AAD);
  }

  it("rejects non-canonical, mis-keyed, unsupported and surrogate-escaped payloads", async () => {
    const { key, out } = await sealedBase();
    const plain = fromUtf8(await aeadOpen(key, out.headerCt, HEADER_AAD));
    expect(plain).toBe(
      '{"v":1,"title":"Churrasco","occurredOn":"2026-02-14","serviceFeeBasisPoints":1000,"fixedFeeCents":500,"newGroupName":null}',
    );
    const variants: [string, string][] = [
      [plain.replace("{", "{ "), "malformed"],
      [
        '{"occurredOn":"2026-02-14","title":"Churrasco","v":1,"serviceFeeBasisPoints":1000,"fixedFeeCents":500,"newGroupName":null}',
        "malformed",
      ],
      [plain.replace('"fixedFeeCents":500', '"fixedFeeCents":500.5'), "malformed"],
      [plain.replace('"v":1', '"v":99'), "unsupported"],
      [plain.replace('"title":"Churrasco"', '"title":"\\ud800ceira"'), "malformed"],
      [plain.replace('"newGroupName":null', '"extra":null'), "malformed"],
    ];
    for (const [json, code] of variants) {
      await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: await resealHeader(key, json) })).rejects.toMatchObject({
        code,
      });
    }
  });

  it("seals a header with a discount in its own version and takes it off the summary total", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const out = await sealRoomDraft({
      roomId: ROOM_ID,
      key,
      header: DISCOUNTED,
      items: baseItems(),
      people: basePeople(),
    });
    expect(fromUtf8(await aeadOpen(key, out.headerCt, HEADER_AAD))).toBe(DISCOUNTED_JSON);
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: out.headerCt })).resolves.toEqual(DISCOUNTED);
    await expect(openRoomSummary({ roomId: ROOM_ID, key, ct: out.summaryCt })).resolves.toMatchObject({
      totalCents: 19_890,
    });
  });

  it("rejects a discount that is zero, misplaced, unnamed or beside an unknown key", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const variants: [string, string][] = [
      [DISCOUNTED_JSON.replace('"discountCents":2500', '"discountCents":0'), "malformed"],
      [DISCOUNTED_JSON.replace('"discountCents":2500', '"discountCents":-1'), "malformed"],
      [DISCOUNTED_JSON.replace('"discountCents":2500', '"discountCents":2500.5'), "malformed"],
      [
        DISCOUNTED_JSON.replace('"discountCents":2500,"newGroupName":null', '"newGroupName":null,"discountCents":2500'),
        "malformed",
      ],
      [DISCOUNTED_JSON.replace('"discountCents":2500,', ""), "malformed"],
      [DISCOUNTED_JSON.replace("}", ',"extra":1}'), "malformed"],
      [DISCOUNTED_JSON.replace('"v":2', '"v":1'), "malformed"],
      [DISCOUNTED_JSON.replace('"v":2', '"v":3'), "unsupported"],
    ];
    for (const [json, code] of variants) {
      await expect(
        openRoomHeader({ roomId: ROOM_ID, key, ct: await resealHeader(key, json) }),
        json,
      ).rejects.toMatchObject({ code });
    }
  });

  it("seals a discount that covers every item, and refuses one cent more", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const sealWith = (discountCents: number) =>
      sealRoomDraft({
        roomId: ROOM_ID,
        key,
        header: { ...DISCOUNTED, discountCents },
        items: baseItems(),
        people: basePeople(),
      });
    const { summaryCt } = await sealWith(19_900);
    await expect(openRoomSummary({ roomId: ROOM_ID, key, ct: summaryCt })).resolves.toMatchObject({ totalCents: 2490 });
    await expect(sealWith(19_901)).rejects.toMatchObject({ code: "malformed" });
  });

  it("rejects irregular whitespace the byte re-encode forbids", async () => {
    const { key, out } = await sealedBase();
    const plain = fromUtf8(await aeadOpen(key, out.headerCt, HEADER_AAD));
    const pretty = JSON.stringify(JSON.parse(plain), null, 2);
    await expect(openRoomHeader({ roomId: ROOM_ID, key, ct: await resealHeader(key, pretty) })).rejects.toMatchObject({
      code: "malformed",
    });
  });

  it("rejects swapped keys and own extra keys", async () => {
    const { key, out } = await sealedBase();
    const plain = fromUtf8(await aeadOpen(key, out.headerCt, HEADER_AAD));
    for (const variant of [
      plain.replace("{", '{"__proto__":null,'),
      plain.replace('"v":1,"title":"Churrasco"', '"title":"Churrasco","v":1'),
    ]) {
      await expect(
        openRoomHeader({ roomId: ROOM_ID, key, ct: await resealHeader(key, variant) }),
      ).rejects.toMatchObject({ code: "malformed" });
    }
  });
});

describe("sealRoomPerson", () => {
  it("seals a standalone identity capsule bound to its slot", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const person: RoomPersonV1 = {
      v: 1,
      displayName: "Bruno",
      avatarUrl: "https://lh3.googleusercontent.com/avatar/bruno",
    };
    const ct = await sealRoomPerson({ roomId: ROOM_ID, slotId: GUEST_SLOT, key, person });
    expect(ct.length).toBeLessThanOrEqual(2048);
    await expect(openRoomPerson({ roomId: ROOM_ID, slotId: GUEST_SLOT, key, ct })).resolves.toEqual(person);
    await expect(openRoomPerson({ roomId: ROOM_ID, slotId: HOST_SLOT, key, ct })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    for (const broken of [
      { ...person, displayName: "" },
      { ...person, avatarUrl: "a".repeat(2049) },
      { ...person, displayName: "a\uD800b" },
    ]) {
      await expect(sealRoomPerson({ roomId: ROOM_ID, slotId: GUEST_SLOT, key, person: broken })).rejects.toThrow(
        CryptoError,
      );
    }
    for (const avatarUrl of [
      "data:image/jpeg;base64,abc",
      "https://example.test/a.jpg",
      "https://lh3.googleusercontent.com@example.test/a.jpg",
    ]) {
      await expect(
        sealRoomPerson({ roomId: ROOM_ID, slotId: GUEST_SLOT, key, person: { ...person, avatarUrl } }),
      ).rejects.toMatchObject({ code: "malformed" });
      const sealed = await aeadSeal(
        key,
        utf8(JSON.stringify({ ...person, avatarUrl })),
        encodeFields("room-draft-person", [ROOM_ID, GUEST_SLOT]),
      );
      await expect(openRoomPerson({ roomId: ROOM_ID, slotId: GUEST_SLOT, key, ct: sealed })).rejects.toMatchObject({
        code: "malformed",
      });
    }
    await expect(sealRoomPerson({ roomId: ROOM_ID, slotId: "not-a-uuid", key, person })).rejects.toThrow(CryptoError);
  });
});

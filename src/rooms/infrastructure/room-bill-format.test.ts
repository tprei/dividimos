import { planRoomFinalize } from "@/rooms/domain/room-bill";
import { ROOM_TICKS_PER_UNIT } from "../domain/claim-ticks";
import { openExpenseMoney, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { describe, expect, it } from "vitest";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { encodeRoomBill, openRoomBill, roomBillAad, sealRoomBill } from "./room-bill-format";
import { type RoomBillIndex } from "../domain/room";
import type { AssignmentBillBreakdown } from "@/rooms/domain/room";

const ROOM_ID = "44444444-4444-4444-8444-444444444444";
const HOST_PARTICIPANT_ID = "55555555-5555-4555-8555-555555555555";
const GUEST_PARTICIPANT_ID = "66666666-6666-4666-8666-666666666666";

const BILL: AssignmentBillBreakdown = {
  status: "active",
  versionNo: 1,
  title: "Almoço",
  occurredOn: "2026-11-27",
  items: [
    {
      description: "Prato feito",
      quantityMilliunits: 2_000,
      unitPriceCents: 2_500,
      totalPriceCents: 5_000,
      icon: "prato",
    },
    { description: "Suco", quantityMilliunits: 1_000, unitPriceCents: 800, totalPriceCents: 800 },
  ],
  itemAssignments: [
    { itemIndex: 0, participantIndex: 0, amountCents: 5_000 },
    { itemIndex: 1, participantIndex: 1, amountCents: 800 },
  ],
  participants: [
    { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false },
    { participantIndex: 1, displayName: "Bruno", avatarUrl: null, isGuest: true, erased: false },
  ],
  shares: [5_000, 800],
  payers: [{ participantIndex: 0, amountCents: 5_800 }],
  totalCents: 5_800,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};

const INDEXES: RoomBillIndex[] = [
  { roomParticipantId: HOST_PARTICIPANT_ID, index: 0 },
  { roomParticipantId: GUEST_PARTICIPANT_ID, index: 1 },
];

const DELETED_BILL: AssignmentBillBreakdown = {
  status: "deleted",
  versionNo: 2,
  title: "Almoço",
  occurredOn: "2026-11-27",
  items: [],
  itemAssignments: null,
  participants: [],
  shares: [],
  payers: [],
  totalCents: 0,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};

const BILL_FIELDS_JSON =
  '"status":"active","versionNo":1,"title":"Almoço","occurredOn":"2026-11-27",' +
  '"items":[{"description":"Prato feito","quantityMilliunits":2000,"unitPriceCents":2500,"totalPriceCents":5000,"icon":"prato"},' +
  '{"description":"Suco","quantityMilliunits":1000,"unitPriceCents":800,"totalPriceCents":800,"icon":null}],' +
  '"itemAssignments":[{"itemIndex":0,"participantIndex":0,"amountCents":5000},{"itemIndex":1,"participantIndex":1,"amountCents":800}],' +
  '"participants":[{"participantIndex":0,"displayName":"Ana","avatarUrl":null,"isGuest":false},' +
  '{"participantIndex":1,"displayName":"Bruno","avatarUrl":null,"isGuest":true}],';
const INDEXES_JSON =
  '"participantIndexes":[{"roomParticipantId":"55555555-5555-4555-8555-555555555555","index":0},' +
  '{"roomParticipantId":"66666666-6666-4666-8666-666666666666","index":1}]}';
const BILL_JSON =
  `{${BILL_FIELDS_JSON}"shares":[5000,800],"payers":[{"participantIndex":0,"amountCents":5800}],` +
  `"totalCents":5800,"serviceFeeBasisPoints":0,"fixedFeeCents":0,${INDEXES_JSON}`;
const DISCOUNTED_JSON =
  `{"v":2,${BILL_FIELDS_JSON}"shares":[4500,720],"payers":[{"participantIndex":0,"amountCents":5220}],` +
  `"totalCents":5220,"serviceFeeBasisPoints":0,"fixedFeeCents":0,"discountCents":580,${INDEXES_JSON}`;
const DISCOUNTED: AssignmentBillBreakdown = {
  ...BILL,
  shares: [4500, 720],
  payers: [{ participantIndex: 0, amountCents: 5220 }],
  totalCents: 5220,
  discountCents: 580,
};

describe("a room bill with a discount", () => {
  async function openJson(json: string, lifecycle: "active" | "deleted" = "active") {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const ct = await aeadSeal(key, utf8(json), roomBillAad({ roomId: ROOM_ID, versionNo: 1, lifecycle }));
    return openRoomBill({ roomId: ROOM_ID, key, versionNo: 1, lifecycle, ct });
  }

  it("leaves a bill without one byte for byte as before", async () => {
    expect(fromUtf8(encodeRoomBill(BILL, INDEXES))).toBe(BILL_JSON);
    expect((await openJson(BILL_JSON)).bill).toEqual(BILL);
  });

  it("seals one in its own version", async () => {
    expect(fromUtf8(encodeRoomBill(DISCOUNTED, INDEXES))).toBe(DISCOUNTED_JSON);
    expect((await openJson(DISCOUNTED_JSON)).bill).toEqual(DISCOUNTED);
  });

  it.each([
    ["a zero discount", DISCOUNTED_JSON.replace('"discountCents":580', '"discountCents":0'), "malformed"],
    ["one cent over the items", DISCOUNTED_JSON.replace('"discountCents":580', '"discountCents":5801'), "malformed"],
    ["an unknown key", DISCOUNTED_JSON.replace('"discountCents":580', '"discountCents":580,"extra":1'), "malformed"],
    [
      "another key order",
      DISCOUNTED_JSON.replace('"fixedFeeCents":0,"discountCents":580', '"discountCents":580,"fixedFeeCents":0'),
      "malformed",
    ],
    ["a discount without its version", DISCOUNTED_JSON.replace('"v":2,', ""), "malformed"],
    ["a version without its discount", DISCOUNTED_JSON.replace('"discountCents":580,', ""), "malformed"],
    ["a version it does not know", DISCOUNTED_JSON.replace('"v":2', '"v":3'), "unsupported"],
  ])("rejects %s", async (_name, json, code) => {
    await expect(openJson(json)).rejects.toMatchObject({ code });
  });

  it("refuses to seal a negative discount, or any on a deleted bill", () => {
    expect(() => encodeRoomBill({ ...BILL, discountCents: -1 }, INDEXES)).toThrow(CryptoError);
    expect(() => encodeRoomBill({ ...DELETED_BILL, discountCents: 1 }, [])).toThrow(CryptoError);
  });
});

describe("room bill capsule", () => {
  it("round-trips the bill and its room participant indexes under the room key", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const ct = await sealRoomBill({ roomId: ROOM_ID, key, bill: BILL, participantIndexes: INDEXES });

    const opened = await openRoomBill({ roomId: ROOM_ID, key, versionNo: 1, lifecycle: "active", ct });
    expect(opened.bill).toEqual(BILL);
    expect(opened.participantIndexes).toEqual(INDEXES);
  });

  it("assigns the two fixed fee cents in canonical order and matches the signed expense", async () => {
    const [host, account, accountSlot, itemId, groupId] = Array.from({ length: 5 }, () => crypto.randomUUID());
    const slots = [HOST_PARTICIPANT_ID, GUEST_PARTICIPANT_ID, accountSlot];
    const guestName = "😀".repeat(41);
    const plan = planRoomFinalize(
      {
        role: "host",
        groupTarget: { kind: "new", name: "Viagem" },
        participantRefs: [],
        room: {
          id: ROOM_ID,
          status: "closed",
          revision: 4,
          selfParticipantId: slots[0],
          topic: null,
          title: "😀".repeat(81),
          occurredOn: BILL.occurredOn,
          fixedFeeCents: 2,
          discountCents: 0,
          serviceFeeBasisPoints: 0,
          totalCents: 6_002,
          items: [
            {
              id: itemId,
              ordinal: 0,
              revision: 1,
              description: "Pizza",
              quantityMilliunits: 1_000,
              unitPriceCents: 6_000,
              totalPriceCents: 6_000,
              splitMode: "per_unit",
            },
          ],
          participants: slots.map((id, ordinal) => ({
            id,
            ordinal,
            displayName: ["Ana", guestName, "Bruno"][ordinal],
            avatarUrl: null,
            isGuest: ordinal === 1,
            removed: false,
            erased: false,
            done: false,
          })),
          claims: slots.map((participantId) => ({ participantId, itemId, ticks: ROOM_TICKS_PER_UNIT / 3 })),
        },
      },
      slots.map((roomParticipantId, index) => ({ roomParticipantId, userId: [host, null, account][index] })),
      [{ participantIndex: 2, amountCents: 6_002 }],
    );
    const roomKey = await importAeadKey(generateSymmetricKeyBytes());
    const epochKey = await importAeadKey(generateSymmetricKeyBytes());
    const { privatePkcs8, publicRaw } = await generateIdentityKeyPair();
    const sealed = await sealExpenseVersion({
      money: plan.money,
      content: plan.content,
      epochKey,
      signingKey: await importSigningKey(privatePkcs8),
      prevHash: new Uint8Array(32),
      metadata: {
        kind: "expense_version",
        seq: 1,
        groupId,
        expenseId: ROOM_ID,
        versionNo: 1,
        authorId: host,
        authorGeneration: 1,
        epoch: 1,
        schemaVersion: 1,
        lifecycle: "active",
        participantUserIds: [host, account].sort(),
        guestIds: plan.bindings.filter(({ kind }) => kind === "guest").map(({ participantId }) => participantId),
        createdAt: `${BILL.occurredOn}T12:00:00Z`,
      },
    });
    const ct = await sealRoomBill({ ...plan, roomId: ROOM_ID, key: roomKey });
    const { bill, participantIndexes } = await openRoomBill({
      roomId: ROOM_ID,
      key: roomKey,
      versionNo: 1,
      lifecycle: "active",
      ct,
    });
    expect(participantIndexes.map(({ roomParticipantId, index }) => [roomParticipantId, bill.shares[index]])).toEqual([
      [slots[0], 2_001],
      [slots[2], 2_001],
      [slots[1], 2_000],
    ]);
    const { money, signatureValid } = await openExpenseMoney(sealed, epochKey, publicRaw);
    expect(signatureValid).toBe(true);
    expect(money).toMatchObject({
      shares: bill.shares,
      totalCents: bill.totalCents,
      payers: [{ participantIndex: 1, amountCents: 6_002 }],
    });
    expect(bill.payers).toEqual(money?.payers);
  });

  it("seals the deleted projection with explicit status and version only", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const ct = await sealRoomBill({ roomId: ROOM_ID, key, bill: DELETED_BILL, participantIndexes: [] });

    const opened = await openRoomBill({ roomId: ROOM_ID, key, versionNo: 2, lifecycle: "deleted", ct });
    expect(opened.bill).toEqual(DELETED_BILL);
    expect(opened.participantIndexes).toEqual([]);
  });

  it("refuses another key, a flipped byte, another room, version or lifecycle", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const ct = await sealRoomBill({ roomId: ROOM_ID, key, bill: BILL, participantIndexes: INDEXES });
    const flipped = ct.slice();
    flipped[flipped.length - 1] ^= 0x01;

    await expect(
      openRoomBill({
        roomId: ROOM_ID,
        key: await importAeadKey(generateSymmetricKeyBytes()),
        versionNo: 1,
        lifecycle: "active",
        ct,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(
      openRoomBill({ roomId: ROOM_ID, key, versionNo: 1, lifecycle: "active", ct: flipped }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(
      openRoomBill({
        roomId: "77777777-7777-4777-8777-777777777777",
        key,
        versionNo: 1,
        lifecycle: "active",
        ct,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(openRoomBill({ roomId: ROOM_ID, key, versionNo: 2, lifecycle: "active", ct })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openRoomBill({ roomId: ROOM_ID, key, versionNo: 1, lifecycle: "deleted", ct })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
  });

  it("accepts only the canonical key set in order", async () => {
    const raw = generateSymmetricKeyBytes();
    const key = await importAeadKey(raw);
    const canonical = fromUtf8(encodeRoomBill(BILL, INDEXES));
    const variants = [
      `{"versionNo":1,"status":"active",${canonical.slice(canonical.indexOf('"title"'), -1)},"extra":null}`,
      canonical.replace('"fixedFeeCents":0,', ""),
      canonical.slice(0, -2),
      "não sou json",
    ];
    for (const variant of variants) {
      const sealed = await aeadSeal(
        key,
        utf8(variant),
        roomBillAad({ roomId: ROOM_ID, versionNo: 1, lifecycle: "active" }),
      );
      await expect(
        openRoomBill({ roomId: ROOM_ID, key: await importAeadKey(raw), versionNo: 1, lifecycle: "active", ct: sealed }),
      ).rejects.toBeInstanceOf(CryptoError);
    }
  });

  it("rejects swapped keys and own extra keys", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const aad = roomBillAad({ roomId: ROOM_ID, versionNo: 1, lifecycle: "active" });
    const canonical = fromUtf8(encodeRoomBill(BILL, INDEXES));
    for (const variant of [
      canonical.replace("{", '{"__proto__":null,'),
      canonical.replace('"status":"active","versionNo":1', '"versionNo":1,"status":"active"'),
    ]) {
      const sealed = await aeadSeal(key, utf8(variant), aad);
      await expect(
        openRoomBill({ roomId: ROOM_ID, key, versionNo: 1, lifecycle: "active", ct: sealed }),
      ).rejects.toMatchObject({ code: "malformed" });
    }
  });

  it("accepts irregular whitespace because only the key set is canonical", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const aad = roomBillAad({ roomId: ROOM_ID, versionNo: 1, lifecycle: "active" });
    const canonical = fromUtf8(encodeRoomBill(BILL, INDEXES));
    const pretty = JSON.stringify(JSON.parse(canonical), null, 2);
    const openPlaintext = async (plaintext: string) =>
      openRoomBill({
        roomId: ROOM_ID,
        key,
        versionNo: 1,
        lifecycle: "active",
        ct: await aeadSeal(key, utf8(plaintext), aad),
      });
    await expect(openPlaintext(pretty)).resolves.toEqual(await openPlaintext(canonical));
  });

  it("refuses out-of-bounds and incoherent bills", () => {
    const bad: Array<[AssignmentBillBreakdown, RoomBillIndex[]]> = [
      [{ ...BILL, title: "" }, INDEXES],
      [{ ...BILL, title: "a".repeat(161) }, INDEXES],
      [{ ...BILL, occurredOn: "2026-13-40" }, INDEXES],
      [{ ...BILL, totalCents: 100_000_000 }, INDEXES],
      [{ ...BILL, serviceFeeBasisPoints: 10_001 }, INDEXES],
      [{ ...BILL, shares: [5_800] }, INDEXES],
      [
        {
          ...BILL,
          payers: [
            { participantIndex: 0, amountCents: 1 },
            { participantIndex: 0, amountCents: 2 },
          ],
        },
        INDEXES,
      ],
      [
        {
          ...BILL,
          participants: [
            ...BILL.participants,
            { participantIndex: 2, displayName: "Carla", avatarUrl: null, isGuest: false, erased: false },
          ],
        },
        INDEXES,
      ],
      [{ ...BILL, items: [] }, INDEXES],
    ];
    for (const [bill, indexes] of bad) {
      expect(() => encodeRoomBill(bill, indexes), `${bill.title}:${bill.status}:${bill.totalCents}`).toThrow(
        CryptoError,
      );
    }
  });

  it("re-encodes a decoded bill to the same canonical bytes", () => {
    const bytes = encodeRoomBill(BILL, INDEXES);
    const parsed = JSON.parse(fromUtf8(bytes));

    expect(encodeRoomBill({ ...parsed, discountCents: 0 }, parsed.participantIndexes)).toEqual(bytes);
  });

  it("keeps every canonical key in the JSON object", () => {
    const parsed = JSON.parse(fromUtf8(encodeRoomBill(BILL, INDEXES))) as Record<string, unknown>;

    expect(Object.keys(parsed)).toEqual([
      "status",
      "versionNo",
      "title",
      "occurredOn",
      "items",
      "itemAssignments",
      "participants",
      "shares",
      "payers",
      "totalCents",
      "serviceFeeBasisPoints",
      "fixedFeeCents",
      "participantIndexes",
    ]);
  });
});

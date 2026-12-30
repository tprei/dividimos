import * as z from "zod/mini";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { parseDiscountCents } from "@/shared/kernel/discount";
import { isItemIconKey } from "@/ledger/domain/item-icon-key";
import { WireBool, WireInt, WireString } from "@/shared/kernel/wire";
import type { AssignmentBillBreakdown, RoomBillIndex } from "@/rooms/domain/room";
import type { ExpenseStatus } from "@/ledger/domain/expense-record";
import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { canonicalRecord, capsuleFields } from "@/shared/kernel/canonical-record";
import { CryptoError } from "@/shared/kernel/crypto-error";

const BILL_LABEL = "room-bill";
const SHARED_KEYS = [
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
] as const;
const CANONICAL_KEYS = [...SHARED_KEYS, "participantIndexes"];
const DISCOUNT_VERSION = 2;
const DISCOUNT_KEYS = ["v", ...SHARED_KEYS, "discountCents", "participantIndexes"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PARTICIPANTS = 50;
const ITEM_KEYS = ["description", "quantityMilliunits", "unitPriceCents", "totalPriceCents", "icon"] as const;
const ASSIGNMENT_KEYS = ["itemIndex", "participantIndex", "amountCents"] as const;
const PARTICIPANT_KEYS = ["participantIndex", "displayName", "avatarUrl", "isGuest"] as const;
const PAYER_KEYS = ["participantIndex", "amountCents"] as const;
const PARTICIPANT_INDEX_KEYS = ["roomParticipantId", "index"] as const;

const BoundedBillInt = (min: number, max: number) => WireInt.check(z.gte(min), z.lte(max));
const InputArray = z.custom<unknown[]>(Array.isArray);
const inputArray = (max: number) => InputArray.check(z.maxLength(max));

const ItemFields = z.object({
  description: WireString,
  quantityMilliunits: BoundedBillInt(1, 999_999_999),
  unitPriceCents: BoundedBillInt(0, MAX_EXPENSE_CENTS),
  totalPriceCents: BoundedBillInt(0, MAX_EXPENSE_CENTS),
  icon: z.nullable(z.custom<string>(isItemIconKey)),
});
const AssignmentFields = z.object({
  itemIndex: BoundedBillInt(0, 99),
  participantIndex: BoundedBillInt(0, MAX_PARTICIPANTS - 1),
  amountCents: BoundedBillInt(0, MAX_EXPENSE_CENTS),
});
const ParticipantFields = z.object({
  participantIndex: BoundedBillInt(0, MAX_PARTICIPANTS - 1),
  displayName: WireString,
  avatarUrl: z.nullable(WireString.check(z.maxLength(2048))),
  isGuest: WireBool,
});
const PayerFields = z.object({
  participantIndex: BoundedBillInt(0, MAX_PARTICIPANTS - 1),
  amountCents: BoundedBillInt(1, MAX_EXPENSE_CENTS),
});
const ParticipantIndexFields = z.object({
  roomParticipantId: WireString.check(z.regex(UUID)),
  index: BoundedBillInt(0, MAX_PARTICIPANTS - 1),
});
const BillFields = z.object({
  status: z.enum(["active", "deleted"]),
  versionNo: BoundedBillInt(1, 2_147_483_647),
  title: WireString,
  occurredOn: WireString,
  items: inputArray(100),
  itemAssignments: z.nullable(inputArray(5000)),
  participants: inputArray(MAX_PARTICIPANTS),
  shares: InputArray,
  payers: InputArray,
  totalCents: BoundedBillInt(0, MAX_EXPENSE_CENTS),
  serviceFeeBasisPoints: BoundedBillInt(0, 10_000),
  fixedFeeCents: BoundedBillInt(0, MAX_EXPENSE_CENTS),
  participantIndexes: inputArray(MAX_PARTICIPANTS),
});

const VersionField = z.object({ v: z.optional(z.unknown()) });
const DiscountField = z.object({ discountCents: BoundedBillInt(1, MAX_EXPENSE_CENTS) });

type BillScope = { roomId: string; versionNo: number; lifecycle: ExpenseStatus };

export function roomBillAad({ roomId, versionNo, lifecycle }: BillScope): Uint8Array {
  if (!UUID.test(roomId)) throw new CryptoError("malformed", "roomId is not a canonical uuid");
  if (!Number.isInteger(versionNo) || versionNo < 1)
    throw new CryptoError("malformed", "versionNo is not a positive integer");
  if (lifecycle !== "active" && lifecycle !== "deleted") throw new CryptoError("malformed", "lifecycle is unknown");
  return encodeFields(BILL_LABEL, [roomId, versionNo, lifecycle]);
}

function text(value: string, field: string, maxLength: number): string {
  if (!value.trim() || (value.length > maxLength && [...value].length > maxLength)) {
    throw new CryptoError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function cents(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new CryptoError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function occurredOn(value: string): string {
  if (!DATE.test(value)) throw new CryptoError("malformed", "occurredOn is not a date");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new CryptoError("malformed", "occurredOn is not a calendar date");
  }
  return value;
}

type CanonicalItem = {
  description: string;
  quantityMilliunits: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon: string | null;
};

function item(value: unknown): CanonicalItem {
  const fields = capsuleFields(ItemFields, canonicalRecord(value, ITEM_KEYS, "room bill item"), "room bill item");
  return { ...fields, description: text(fields.description, "description", 240) };
}

type CanonicalAssignment = { itemIndex: number; participantIndex: number; amountCents: number };

function assignment(value: unknown): CanonicalAssignment {
  return capsuleFields(
    AssignmentFields,
    canonicalRecord(value, ASSIGNMENT_KEYS, "room bill assignment"),
    "room bill assignment",
  );
}

type CanonicalParticipant = {
  participantIndex: number;
  displayName: string;
  avatarUrl: string | null;
  isGuest: boolean;
};

function participant(value: unknown): CanonicalParticipant {
  const fields = capsuleFields(
    ParticipantFields,
    canonicalRecord(value, PARTICIPANT_KEYS, "room bill participant"),
    "room bill participant",
  );
  return { ...fields, displayName: text(fields.displayName, "displayName", 80) };
}

type CanonicalPayer = { participantIndex: number; amountCents: number };

function payer(value: unknown): CanonicalPayer {
  return capsuleFields(PayerFields, canonicalRecord(value, PAYER_KEYS, "room bill payer"), "room bill payer");
}

type CanonicalIndex = { roomParticipantId: string; index: number };

function participantIndex(value: unknown): CanonicalIndex {
  return capsuleFields(
    ParticipantIndexFields,
    canonicalRecord(value, PARTICIPANT_INDEX_KEYS, "room bill participant index"),
    "room bill participant index",
  );
}

function billRecord(raw: unknown): { record: Record<string, unknown>; discountCents: number } {
  const { v } = capsuleFields(VersionField, raw, "room bill");
  if (v === undefined) return { record: canonicalRecord(raw, CANONICAL_KEYS, "room bill"), discountCents: 0 };
  if (v !== DISCOUNT_VERSION) throw new CryptoError("unsupported", "room bill schema is not known");
  const record = canonicalRecord(raw, DISCOUNT_KEYS, "room bill");
  return { record, discountCents: capsuleFields(DiscountField, record, "room bill").discountCents };
}

function decodeRoomBillJson(bytes: Uint8Array): { bill: AssignmentBillBreakdown; participantIndexes: RoomBillIndex[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError("malformed", "room bill is not JSON");
  }
  const opened = billRecord(raw);
  const { discountCents } = opened;
  const record = capsuleFields(BillFields, opened.record, "room bill");
  const { status, versionNo, totalCents, serviceFeeBasisPoints, fixedFeeCents } = record;
  const title = text(record.title, "title", 160);
  const date = occurredOn(record.occurredOn);

  const items = record.items.map(item);
  const itemsCents = items.reduce((sum, { totalPriceCents }) => sum + totalPriceCents, 0);
  if (!parseDiscountCents(discountCents, itemsCents).ok) {
    throw new CryptoError("malformed", "discountCents is over the items subtotal");
  }
  const assignments = record.itemAssignments === null ? null : record.itemAssignments.map(assignment);
  const participants = record.participants.map(participant);
  const shares = record.shares.map((share) => cents(share, "share", 0, MAX_EXPENSE_CENTS));
  if (shares.length !== participants.length) throw new CryptoError("malformed", "shares do not match participants");
  const payers = record.payers.map(payer);
  if (new Set(payers.map((payerEntry) => payerEntry.participantIndex)).size !== payers.length) {
    throw new CryptoError("malformed", "payers repeat a participant");
  }

  const canonicalIndexes = record.participantIndexes.map(participantIndex);
  if (
    new Set(canonicalIndexes.map((entry) => entry.roomParticipantId)).size !== canonicalIndexes.length ||
    new Set(canonicalIndexes.map((entry) => entry.index)).size !== canonicalIndexes.length
  ) {
    throw new CryptoError("malformed", "participantIndexes repeat a room participant or index");
  }

  if (status === "deleted") {
    if (
      items.length !== 0 ||
      assignments !== null ||
      participants.length !== 0 ||
      payers.length !== 0 ||
      canonicalIndexes.length !== 0 ||
      totalCents !== 0
    ) {
      throw new CryptoError("malformed", "deleted bill capsule is not the empty projection");
    }
  } else {
    if (
      items.length === 0 ||
      participants.length === 0 ||
      (versionNo === 1 && canonicalIndexes.length !== participants.length)
    ) {
      throw new CryptoError("malformed", "active bill capsule is empty");
    }
    if (canonicalIndexes.some((entry) => entry.index >= participants.length)) {
      throw new CryptoError("malformed", "participantIndex points outside the bill participants");
    }
  }

  return {
    bill: {
      status,
      versionNo,
      title,
      occurredOn: date,
      items: items.map(({ description, quantityMilliunits, unitPriceCents, totalPriceCents, icon }) => ({
        description,
        quantityMilliunits,
        unitPriceCents,
        totalPriceCents,
        ...(icon === null ? {} : { icon }),
      })),
      itemAssignments: assignments,
      participants: participants.map((person) => ({ ...person, erased: false })),
      shares,
      payers,
      totalCents,
      serviceFeeBasisPoints,
      fixedFeeCents,
      discountCents,
    },
    participantIndexes: canonicalIndexes.map(({ roomParticipantId, index: billIndex }) => ({
      roomParticipantId,
      index: billIndex,
    })),
  };
}

export function encodeRoomBill(
  bill: AssignmentBillBreakdown,
  participantIndexes: readonly RoomBillIndex[],
): Uint8Array {
  const { discountCents } = bill;
  const canonical = utf8(
    JSON.stringify({
      ...(discountCents === 0 ? {} : { v: DISCOUNT_VERSION }),
      status: bill.status,
      versionNo: bill.versionNo,
      title: bill.title,
      occurredOn: bill.occurredOn,
      items: bill.items.map((entry) => ({
        description: entry.description,
        quantityMilliunits: entry.quantityMilliunits,
        unitPriceCents: entry.unitPriceCents,
        totalPriceCents: entry.totalPriceCents,
        icon: entry.icon ?? null,
      })),
      itemAssignments:
        bill.itemAssignments === null
          ? null
          : bill.itemAssignments.map((entry) => ({
              itemIndex: entry.itemIndex,
              participantIndex: entry.participantIndex,
              amountCents: entry.amountCents,
            })),
      participants: bill.participants.map((entry) => ({
        participantIndex: entry.participantIndex,
        displayName: entry.displayName,
        avatarUrl: entry.avatarUrl,
        isGuest: entry.isGuest,
      })),
      shares: [...bill.shares],
      payers: bill.payers.map((entry) => ({
        participantIndex: entry.participantIndex,
        amountCents: entry.amountCents,
      })),
      totalCents: bill.totalCents,
      serviceFeeBasisPoints: bill.serviceFeeBasisPoints,
      fixedFeeCents: bill.fixedFeeCents,
      ...(discountCents === 0 ? {} : { discountCents }),
      participantIndexes: participantIndexes.map((entry) => ({
        roomParticipantId: entry.roomParticipantId,
        index: entry.index,
      })),
    }),
  );
  decodeRoomBillJson(canonical);
  return canonical;
}

export async function sealRoomBill(input: {
  roomId: string;
  key: CryptoKey;
  bill: AssignmentBillBreakdown;
  participantIndexes: RoomBillIndex[];
}): Promise<Uint8Array> {
  return aeadSeal(
    input.key,
    encodeRoomBill(input.bill, input.participantIndexes),
    roomBillAad({ roomId: input.roomId, versionNo: input.bill.versionNo, lifecycle: input.bill.status }),
  );
}

export async function openRoomBill(input: {
  roomId: string;
  key: CryptoKey;
  versionNo: number;
  lifecycle: ExpenseStatus;
  ct: Uint8Array;
}): Promise<{ bill: AssignmentBillBreakdown; participantIndexes: RoomBillIndex[] }> {
  return decodeRoomBillJson(
    await aeadOpen(
      input.key,
      input.ct,
      roomBillAad({ roomId: input.roomId, versionNo: input.versionNo, lifecycle: input.lifecycle }),
    ),
  );
}

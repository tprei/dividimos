import { isItemIconKey } from "@/lib/item-icons";
import type { AssignmentBillBreakdown } from "@/types/assignment-room";
import type { ExpenseStatus } from "@/types/ledger";
import { aeadOpen, aeadSeal } from "./aead";
import { encodeFields, fromUtf8, utf8 } from "./bytes";
import { E2eeError } from "./errors";

/**
 * The encrypted bill capsule a finalized room serves to people who hold the
 * room key but no group epoch keys. Scope is the room plus the expense
 * version and lifecycle the capsule was sealed for, so a capsule never
 * decrypts against another room, version or lifecycle.
 */
export type RoomBillIndex = { roomParticipantId: string; index: number };

const BILL_LABEL = "room-bill";
const CANONICAL_KEYS = [
  "status", "versionNo", "title", "occurredOn", "items", "itemAssignments", "participants",
  "shares", "payers", "totalCents", "serviceFeeBasisPoints", "fixedFeeCents", "participantIndexes",
] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CENTS = 99_999_999;
const MAX_PARTICIPANTS = 50;

type BillScope = { roomId: string; versionNo: number; lifecycle: ExpenseStatus };

export function roomBillAad({ roomId, versionNo, lifecycle }: BillScope): Uint8Array {
  if (!UUID.test(roomId)) throw new E2eeError("malformed", "roomId is not a canonical uuid");
  if (!Number.isInteger(versionNo) || versionNo < 1) throw new E2eeError("malformed", "versionNo is not a positive integer");
  if (lifecycle !== "active" && lifecycle !== "deleted") throw new E2eeError("malformed", "lifecycle is unknown");
  return encodeFields(BILL_LABEL, [roomId, versionNo, lifecycle]);
}

function text(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new E2eeError("malformed", `${field} is not a string`);
  if (!value.trim() || (value.length > maxLength && [...value].length > maxLength)) {
    throw new E2eeError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function cents(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new E2eeError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function index(value: unknown, field: string, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new E2eeError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function occurredOn(value: unknown): string {
  if (typeof value !== "string" || !DATE.test(value)) throw new E2eeError("malformed", "occurredOn is not a date");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new E2eeError("malformed", "occurredOn is not a calendar date");
  }
  return value;
}

type CanonicalItem = { description: string; quantityMilliunits: number; unitPriceCents: number; totalPriceCents: number; icon: string | null };

function item(value: unknown): CanonicalItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new E2eeError("malformed", "item is not an object");
  }
  const keys = Object.keys(value);
  if (keys.length !== 5 || !keys.every((key, position) => key === ["description", "quantityMilliunits", "unitPriceCents", "totalPriceCents", "icon"][position])) {
    throw new E2eeError("malformed", "item keys are not exactly the canonical five");
  }
  const record = value as Record<string, unknown>;
  const icon = record.icon;
  if (icon !== null && !isItemIconKey(icon)) throw new E2eeError("malformed", "icon is not a known key");
  return {
    description: text(record.description, "description", 240),
    quantityMilliunits: cents(record.quantityMilliunits, "quantityMilliunits", 1, 999_999_999),
    unitPriceCents: cents(record.unitPriceCents, "unitPriceCents", 0, MAX_CENTS),
    totalPriceCents: cents(record.totalPriceCents, "totalPriceCents", 0, MAX_CENTS),
    icon,
  };
}

type CanonicalAssignment = { itemIndex: number; participantIndex: number; amountCents: number };

function assignment(value: unknown): CanonicalAssignment {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new E2eeError("malformed", "itemAssignment is not an object");
  }
  const keys = Object.keys(value);
  if (keys.length !== 3 || !keys.every((key, position) => key === ["itemIndex", "participantIndex", "amountCents"][position])) {
    throw new E2eeError("malformed", "itemAssignment keys are not exactly the canonical three");
  }
  const record = value as Record<string, unknown>;
  return {
    itemIndex: index(record.itemIndex, "itemIndex", 99),
    participantIndex: index(record.participantIndex, "participantIndex", MAX_PARTICIPANTS - 1),
    amountCents: cents(record.amountCents, "amountCents", 0, MAX_CENTS),
  };
}

type CanonicalParticipant = { participantIndex: number; displayName: string; avatarUrl: string | null; isGuest: boolean };

function participant(value: unknown): CanonicalParticipant {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new E2eeError("malformed", "bill participant is not an object");
  }
  const keys = Object.keys(value);
  if (keys.length !== 4 || !keys.every((key, position) => key === ["participantIndex", "displayName", "avatarUrl", "isGuest"][position])) {
    throw new E2eeError("malformed", "bill participant keys are not exactly the canonical four");
  }
  const record = value as Record<string, unknown>;
  const avatarUrl = record.avatarUrl;
  if (avatarUrl !== null && (typeof avatarUrl !== "string" || avatarUrl.length > 2048)) {
    throw new E2eeError("malformed", "avatarUrl is out of bounds");
  }
  if (typeof record.isGuest !== "boolean") throw new E2eeError("malformed", "isGuest is not a boolean");
  return {
    participantIndex: index(record.participantIndex, "participantIndex", MAX_PARTICIPANTS - 1),
    displayName: text(record.displayName, "displayName", 80),
    avatarUrl,
    isGuest: record.isGuest,
  };
}

type CanonicalPayer = { participantIndex: number; amountCents: number };

function payer(value: unknown): CanonicalPayer {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new E2eeError("malformed", "payer is not an object");
  }
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.every((key, position) => key === ["participantIndex", "amountCents"][position])) {
    throw new E2eeError("malformed", "payer keys are not exactly the canonical two");
  }
  const record = value as Record<string, unknown>;
  return {
    participantIndex: index(record.participantIndex, "participantIndex", MAX_PARTICIPANTS - 1),
    amountCents: cents(record.amountCents, "amountCents", 1, MAX_CENTS),
  };
}

type CanonicalIndex = { roomParticipantId: string; index: number };

function participantIndex(value: unknown): CanonicalIndex {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new E2eeError("malformed", "participantIndex entry is not an object");
  }
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.every((key, position) => key === ["roomParticipantId", "index"][position])) {
    throw new E2eeError("malformed", "participantIndex entry keys are not exactly the canonical two");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.roomParticipantId !== "string" || !UUID.test(record.roomParticipantId)) {
    throw new E2eeError("malformed", "roomParticipantId is not a canonical uuid");
  }
  return { roomParticipantId: record.roomParticipantId, index: index(record.index, "index", MAX_PARTICIPANTS - 1) };
}

function decodeRoomBillJson(bytes: Uint8Array): { bill: AssignmentBillBreakdown; participantIndexes: RoomBillIndex[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new E2eeError("malformed", "room bill is not JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new E2eeError("malformed", "room bill is not an object");
  }
  const keys = Object.keys(raw);
  if (keys.length !== CANONICAL_KEYS.length || !keys.every((key, position) => key === CANONICAL_KEYS[position])) {
    throw new E2eeError("malformed", "room bill keys are not exactly the canonical set");
  }
  const record = raw as Record<string, unknown>;
  const status = record.status;
  if (status !== "active" && status !== "deleted") throw new E2eeError("malformed", "status is unknown");
  const versionNo = cents(record.versionNo, "versionNo", 1, 2_147_483_647);
  const title = text(record.title, "title", 160);
  const date = occurredOn(record.occurredOn);

  if (!Array.isArray(record.items) || record.items.length > 100) throw new E2eeError("malformed", "items are out of bounds");
  const items = record.items.map(item);
  const itemAssignments = record.itemAssignments === null ? null : record.itemAssignments;
  if (itemAssignments !== null) {
    if (!Array.isArray(itemAssignments) || itemAssignments.length > 5000) {
      throw new E2eeError("malformed", "itemAssignments are out of bounds");
    }
  }
  const assignments = itemAssignments === null ? null : itemAssignments.map(assignment);

  if (!Array.isArray(record.participants) || record.participants.length > MAX_PARTICIPANTS) {
    throw new E2eeError("malformed", "participants are out of bounds");
  }
  const participants = record.participants.map(participant);

  if (!Array.isArray(record.shares)) throw new E2eeError("malformed", "shares is not an array");
  const shares = record.shares.map((share) => cents(share, "share", 0, MAX_CENTS));
  if (shares.length !== participants.length) throw new E2eeError("malformed", "shares do not match participants");

  if (!Array.isArray(record.payers)) throw new E2eeError("malformed", "payers is not an array");
  const payers = record.payers.map(payer);
  if (new Set(payers.map((payerEntry) => payerEntry.participantIndex)).size !== payers.length) {
    throw new E2eeError("malformed", "payers repeat a participant");
  }

  const totalCents = cents(record.totalCents, "totalCents", 0, MAX_CENTS);
  const serviceFeeBasisPoints = cents(record.serviceFeeBasisPoints, "serviceFeeBasisPoints", 0, 10_000);
  const fixedFeeCents = cents(record.fixedFeeCents, "fixedFeeCents", 0, MAX_CENTS);

  if (!Array.isArray(record.participantIndexes) || record.participantIndexes.length > MAX_PARTICIPANTS) {
    throw new E2eeError("malformed", "participantIndexes are out of bounds");
  }
  const canonicalIndexes = record.participantIndexes.map(participantIndex);
  if (new Set(canonicalIndexes.map((entry) => entry.roomParticipantId)).size !== canonicalIndexes.length ||
      new Set(canonicalIndexes.map((entry) => entry.index)).size !== canonicalIndexes.length) {
    throw new E2eeError("malformed", "participantIndexes repeat a room participant or index");
  }

  if (status === "deleted") {
    if (items.length !== 0 || assignments !== null || participants.length !== 0 ||
        payers.length !== 0 || canonicalIndexes.length !== 0 || totalCents !== 0) {
      throw new E2eeError("malformed", "deleted bill capsule is not the empty projection");
    }
  } else {
    if (items.length === 0 || participants.length === 0 ||
        (versionNo === 1 && canonicalIndexes.length !== participants.length)) {
      throw new E2eeError("malformed", "active bill capsule is empty");
    }
    if (canonicalIndexes.some((entry) => entry.index >= participants.length)) {
      throw new E2eeError("malformed", "participantIndex points outside the bill participants");
    }
  }

  return {
    bill: {
      status, versionNo, title, occurredOn: date,
      items: items.map(({ description, quantityMilliunits, unitPriceCents, totalPriceCents, icon }) => ({
        description, quantityMilliunits, unitPriceCents, totalPriceCents,
        ...(icon === null ? {} : { icon }),
      })),
      itemAssignments: assignments,
      participants: participants.map((person) => ({ ...person, erased: false })),
      shares, payers, totalCents, serviceFeeBasisPoints, fixedFeeCents,
    },
    participantIndexes: canonicalIndexes.map(({ roomParticipantId, index: billIndex }) => ({ roomParticipantId, index: billIndex })),
  };
}

export function encodeRoomBill(bill: AssignmentBillBreakdown, participantIndexes: readonly RoomBillIndex[]): Uint8Array {
  const canonical = utf8(JSON.stringify({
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
    itemAssignments: bill.itemAssignments === null ? null : bill.itemAssignments.map((entry) => ({
      itemIndex: entry.itemIndex, participantIndex: entry.participantIndex, amountCents: entry.amountCents,
    })),
    participants: bill.participants.map((entry) => ({
      participantIndex: entry.participantIndex, displayName: entry.displayName,
      avatarUrl: entry.avatarUrl, isGuest: entry.isGuest,
    })),
    shares: [...bill.shares],
    payers: bill.payers.map((entry) => ({ participantIndex: entry.participantIndex, amountCents: entry.amountCents })),
    totalCents: bill.totalCents,
    serviceFeeBasisPoints: bill.serviceFeeBasisPoints,
    fixedFeeCents: bill.fixedFeeCents,
    participantIndexes: participantIndexes.map((entry) => ({ roomParticipantId: entry.roomParticipantId, index: entry.index })),
  }));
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
    await aeadOpen(input.key, input.ct, roomBillAad({ roomId: input.roomId, versionNo: input.versionNo, lifecycle: input.lifecycle })),
  );
}

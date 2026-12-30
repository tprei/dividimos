import * as z from "zod/mini";
import { claimTicksForQuantity } from "../domain/claim-ticks";
import {
  MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS,
  MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
} from "@/ledger/domain/expense-limits";
import { parseDiscountCents } from "@/shared/kernel/discount";
import { computeServiceFeeCents, parseServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { sumExpenseCents, parseExpenseCents, type ExpenseCents } from "@/shared/kernel/cents";
import { type ItemIcon } from "@/expenses/domain/item-icons";
import { isItemIconKey } from "@/ledger/domain/item-icon-key";
import { codePoints, MAX_GUEST_DISPLAY_NAME_CODE_POINTS } from "@/ledger/domain/fact-codec";
import { computeExpenseLineTotalCents, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { WireString } from "@/shared/kernel/wire";
import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { encodeFields, equalBytes, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { canonicalRecord, capsuleFields } from "@/shared/kernel/canonical-record";
import { CryptoError } from "@/shared/kernel/crypto-error";

export type RoomHeaderV1 = {
  v: 1;
  title: string;
  occurredOn: string;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  newGroupName: string | null;
};

export type RoomHeaderV2 = Omit<RoomHeaderV1, "v"> & { v: 2; discountCents: number };

export type RoomHeader = RoomHeaderV1 | RoomHeaderV2;

export type RoomItemV1 = {
  v: 1;
  description: string;
  quantityMilliunits: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon: ItemIcon | null;
};

export type RoomPersonV1 = { v: 1; displayName: string; avatarUrl: string | null };

export type RoomSummaryV1 = { v: 1; title: string; occurredOn: string; totalCents: number };

export type SealedRoomDraft = {
  headerCt: Uint8Array;
  summaryCt: Uint8Array;
  items: { id: string; ordinal: number; quantityMilliunits: number; ct: Uint8Array }[];
  people: { id: string; ct: Uint8Array }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DRAFT_CT = 2048;
const MAX_ITEMS = 100;
const MAX_PEOPLE = 50;
const MAX_GROUP_NAME_CODE_POINTS = 80;
const MAX_AVATAR_URL_CODE_POINTS = 2048;

type KeysByVersion = ReadonlyMap<unknown, readonly string[]>;

const HEADER_KEYS: KeysByVersion = new Map([
  [1, ["v", "title", "occurredOn", "serviceFeeBasisPoints", "fixedFeeCents", "newGroupName"]],
  [2, ["v", "title", "occurredOn", "serviceFeeBasisPoints", "fixedFeeCents", "discountCents", "newGroupName"]],
]);
const ITEM_KEYS: KeysByVersion = new Map([
  [1, ["v", "description", "quantityMilliunits", "unitPriceCents", "totalPriceCents", "icon"]],
]);
const PERSON_KEYS: KeysByVersion = new Map([[1, ["v", "displayName", "avatarUrl"]]]);
const SUMMARY_KEYS: KeysByVersion = new Map([[1, ["v", "title", "occurredOn", "totalCents"]]]);

const VersionField = z.object({ v: z.unknown() });
const DiscountField = z.object({ discountCents: z.unknown() });
const HeaderFields = z.object({
  title: WireString,
  occurredOn: WireString,
  serviceFeeBasisPoints: z.unknown(),
  fixedFeeCents: z.unknown(),
  newGroupName: z.nullable(WireString),
});
const ItemFields = z.object({
  description: WireString,
  quantityMilliunits: z.number(),
  unitPriceCents: z.unknown(),
  totalPriceCents: z.unknown(),
  icon: z.nullable(z.custom<string>(isItemIconKey)),
});
const PersonFields = z.object({ displayName: WireString, avatarUrl: z.nullable(WireString) });
const SummaryFields = z.object({ title: WireString, occurredOn: WireString, totalCents: z.unknown() });

function scopeUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value))
    throw new CryptoError("malformed", `${field} is not a canonical uuid`);
  return value;
}

function requireQuantity(value: number): number {
  const result = claimTicksForQuantity(value);
  if (!result.ok) throw new CryptoError("malformed", "quantityMilliunits is out of bounds");
  return value;
}

function scalarText(value: string, field: string): string {
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit === 0) throw new CryptoError("malformed", `${field} contains NUL`);
    const paired =
      unit >= 0xd800 &&
      unit <= 0xdbff &&
      i + 1 < value.length &&
      value.charCodeAt(i + 1) >= 0xdc00 &&
      value.charCodeAt(i + 1) <= 0xdfff;
    if (unit >= 0xd800 && unit <= 0xdfff && !paired)
      throw new CryptoError("malformed", `${field} has a lone surrogate`);
    if (paired) i++;
  }
  return value;
}

function boundedText(value: string, field: string, maxCodePoints: number): string {
  const text = scalarText(value, field);
  const length = codePoints(text.trim());
  if (length < 1 || length > maxCodePoints) throw new CryptoError("malformed", `${field} is out of bounds`);
  return text;
}

function nullableAvatarUrl(value: string | null): string | null {
  if (value === null) return null;
  const raw = scalarText(value, "avatarUrl");
  if (raw.length > MAX_AVATAR_URL_CODE_POINTS) throw new CryptoError("malformed", "avatarUrl is out of bounds");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CryptoError("malformed", "avatarUrl is not a public profile photo");
  }
  if (
    url.href !== raw ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/^[^.]+\.googleusercontent\.com$/.test(url.hostname)
  ) {
    throw new CryptoError("malformed", "avatarUrl is not a public profile photo");
  }
  return raw;
}

function occurredOn(value: string): string {
  if (!DATE.test(value)) throw new CryptoError("malformed", "occurredOn is not a calendar date");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new CryptoError("malformed", "occurredOn is not a calendar date");
  }
  return value;
}

function allowedCents(value: unknown, field: string): ExpenseCents {
  const result = parseExpenseCents(value, "allow");
  if (!result.ok) throw new CryptoError("malformed", `${field} is out of bounds`);
  return result.value;
}

function feeBasisPoints(value: unknown): number {
  const result = parseServiceFeeBasisPoints(value);
  if (!result.ok) throw new CryptoError("malformed", "serviceFeeBasisPoints is out of bounds");
  return result.value;
}

function capsuleRecord(bytes: Uint8Array, keysByVersion: KeysByVersion, what: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError("malformed", `${what} is not JSON`);
  }
  const keys = keysByVersion.get(capsuleFields(VersionField, raw, what).v);
  if (keys === undefined) throw new CryptoError("unsupported", `${what} schema is not known`);
  const record = canonicalRecord(raw, keys, what);
  if (!equalBytes(utf8(JSON.stringify(record)), bytes)) throw new CryptoError("malformed", `${what} is not canonical`);
  return record;
}

function headerDiscount(record: Record<string, unknown>): number {
  const { discountCents } = capsuleFields(DiscountField, record, "room draft header");
  const result = parseExpenseCents(discountCents, "positive");
  if (!result.ok) throw new CryptoError("malformed", "discountCents is out of bounds");
  return result.value;
}

function decodeHeaderRecord(record: Record<string, unknown>): RoomHeader {
  const fields = capsuleFields(HeaderFields, record, "room draft header");
  const header = {
    title: boundedText(fields.title, "title", MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS),
    occurredOn: occurredOn(fields.occurredOn),
    serviceFeeBasisPoints: feeBasisPoints(fields.serviceFeeBasisPoints),
    fixedFeeCents: allowedCents(fields.fixedFeeCents, "fixedFeeCents"),
    newGroupName:
      fields.newGroupName === null
        ? null
        : boundedText(fields.newGroupName, "newGroupName", MAX_GROUP_NAME_CODE_POINTS),
  };
  return record.v === 2 ? { v: 2, ...header, discountCents: headerDiscount(record) } : { v: 1, ...header };
}

function decodeItemRecord(record: Record<string, unknown>): RoomItemV1 {
  const fields = capsuleFields(ItemFields, record, "room draft item");
  const description = boundedText(fields.description, "description", MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS);
  const quantityMilliunits = requireQuantity(fields.quantityMilliunits);
  const unitPriceCents = allowedCents(fields.unitPriceCents, "unitPriceCents");
  const totalPriceCents = allowedCents(fields.totalPriceCents, "totalPriceCents");
  const icon = fields.icon;
  const lineTotal = computeExpenseLineTotalCents(quantityMilliunits as ExpenseQuantity, unitPriceCents);
  if (!lineTotal.ok || lineTotal.value !== totalPriceCents) {
    throw new CryptoError("malformed", "totalPriceCents is not the exact line total");
  }
  return {
    v: 1,
    description,
    quantityMilliunits,
    unitPriceCents,
    totalPriceCents,
    icon: icon === null ? null : (icon as ItemIcon),
  };
}

function decodePersonRecord(record: Record<string, unknown>): RoomPersonV1 {
  const fields = capsuleFields(PersonFields, record, "room draft person");
  return {
    v: 1,
    displayName: boundedText(fields.displayName, "displayName", MAX_GUEST_DISPLAY_NAME_CODE_POINTS),
    avatarUrl: nullableAvatarUrl(fields.avatarUrl),
  };
}

function decodeSummaryRecord(record: Record<string, unknown>): RoomSummaryV1 {
  const fields = capsuleFields(SummaryFields, record, "room draft summary");
  const totalCents = parseExpenseCents(fields.totalCents, "positive");
  if (!totalCents.ok) throw new CryptoError("malformed", "totalCents is out of bounds");
  return {
    v: 1,
    title: boundedText(fields.title, "title", MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS),
    occurredOn: occurredOn(fields.occurredOn),
    totalCents: totalCents.value,
  };
}

function encodeHeader(header: RoomHeader): Uint8Array {
  const bytes = utf8(
    JSON.stringify({
      v: header.v,
      title: header.title,
      occurredOn: header.occurredOn,
      serviceFeeBasisPoints: header.serviceFeeBasisPoints,
      fixedFeeCents: header.fixedFeeCents,
      ...(header.v === 2 ? { discountCents: header.discountCents } : {}),
      newGroupName: header.newGroupName,
    }),
  );
  decodeHeaderRecord(capsuleRecord(bytes, HEADER_KEYS, "room draft header"));
  return bytes;
}

function encodeItem(item: RoomItemV1): Uint8Array {
  const bytes = utf8(
    JSON.stringify({
      v: 1,
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      icon: item.icon ?? null,
    }),
  );
  decodeItemRecord(capsuleRecord(bytes, ITEM_KEYS, "room draft item"));
  return bytes;
}

function encodePerson(person: RoomPersonV1): Uint8Array {
  const bytes = utf8(JSON.stringify({ v: 1, displayName: person.displayName, avatarUrl: person.avatarUrl ?? null }));
  decodePersonRecord(capsuleRecord(bytes, PERSON_KEYS, "room draft person"));
  return bytes;
}

function encodeSummary(summary: RoomSummaryV1): Uint8Array {
  const bytes = utf8(
    JSON.stringify({
      v: 1,
      title: summary.title,
      occurredOn: summary.occurredOn,
      totalCents: summary.totalCents,
    }),
  );
  decodeSummaryRecord(capsuleRecord(bytes, SUMMARY_KEYS, "room draft summary"));
  return bytes;
}

function headerAad(roomId: string): Uint8Array {
  return encodeFields("room-draft-header", [roomId]);
}
function itemAad(roomId: string, itemId: string, ordinal: number, quantityMilliunits: number): Uint8Array {
  return encodeFields("room-draft-item", [roomId, itemId, ordinal, quantityMilliunits]);
}
function personAad(roomId: string, slotId: string): Uint8Array {
  return encodeFields("room-draft-person", [roomId, slotId]);
}
function summaryAad(roomId: string): Uint8Array {
  return encodeFields("room-draft-summary", [roomId]);
}

function withinCapsuleBound(ct: Uint8Array, what: string): Uint8Array {
  if (!(ct instanceof Uint8Array)) throw new CryptoError("malformed", `${what} is not bytes`);
  if (ct.length > MAX_DRAFT_CT) throw new CryptoError("malformed", `${what} is over the capsule bound`);
  return ct;
}

async function openDraftCapsule(
  key: CryptoKey,
  ct: Uint8Array,
  aad: Uint8Array,
  keys: KeysByVersion,
  what: string,
): Promise<Record<string, unknown>> {
  return capsuleRecord(await aeadOpen(key, withinCapsuleBound(ct, what), aad), keys, what);
}

export function roomHeaderDiscount(header: RoomHeader): number {
  return header.v === 2 ? header.discountCents : 0;
}

export function summaryTotal(lineTotals: readonly ExpenseCents[], header: RoomHeader): ExpenseCents {
  const subtotal = sumExpenseCents(lineTotals);
  if (!subtotal.ok) throw new CryptoError("malformed", "items subtotal is out of bounds");
  const fee = computeServiceFeeCents(subtotal.value, feeBasisPoints(header.serviceFeeBasisPoints));
  if (!fee.ok) throw new CryptoError("malformed", "service fee is out of bounds");
  const fixedFeeCents = allowedCents(header.fixedFeeCents, "fixedFeeCents");
  const discount = parseDiscountCents(roomHeaderDiscount(header), subtotal.value);
  if (!discount.ok) throw new CryptoError("malformed", "discountCents is over the items subtotal");
  const total = parseExpenseCents(subtotal.value + fee.value + fixedFeeCents - discount.value, "positive");
  if (!total.ok) throw new CryptoError("malformed", "summary total is out of bounds");
  return total.value;
}

export async function sealRoomDraft(input: {
  roomId: string;
  key: CryptoKey;
  header: RoomHeader;
  items: readonly (RoomItemV1 & { id: string; ordinal: number })[];
  people: readonly (RoomPersonV1 & { id: string })[];
}): Promise<SealedRoomDraft> {
  const roomId = scopeUuid(input.roomId, "roomId");
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_ITEMS) {
    throw new CryptoError("malformed", "items are out of bounds");
  }
  if (!Array.isArray(input.people) || input.people.length < 1 || input.people.length > MAX_PEOPLE) {
    throw new CryptoError("malformed", "people are out of bounds");
  }
  const itemIds = new Set<string>();
  const lineTotals: ExpenseCents[] = [];
  const sealedItems: { id: string; ordinal: number; quantityMilliunits: number; ct: Uint8Array }[] = [];
  for (const [ordinal, item] of input.items.entries()) {
    const id = scopeUuid(item.id, "item id");
    if (itemIds.has(id)) throw new CryptoError("malformed", "items repeat an id");
    itemIds.add(id);
    if (item.ordinal !== ordinal) throw new CryptoError("malformed", "items are not canonically ordered");
    lineTotals.push(allowedCents(item.totalPriceCents, "totalPriceCents"));
    sealedItems.push({
      id,
      ordinal,
      quantityMilliunits: item.quantityMilliunits,
      ct: withinCapsuleBound(
        await aeadSeal(input.key, encodeItem(item), itemAad(roomId, id, ordinal, item.quantityMilliunits)),
        "item capsule",
      ),
    });
  }
  const peopleIds = new Set<string>();
  const sealedPeople: { id: string; ct: Uint8Array }[] = [];
  for (const person of input.people) {
    const id = scopeUuid(person.id, "person id");
    if (peopleIds.has(id)) throw new CryptoError("malformed", "people repeat an id");
    peopleIds.add(id);
    sealedPeople.push({
      id,
      ct: withinCapsuleBound(await aeadSeal(input.key, encodePerson(person), personAad(roomId, id)), "person capsule"),
    });
  }
  return {
    headerCt: withinCapsuleBound(
      await aeadSeal(input.key, encodeHeader(input.header), headerAad(roomId)),
      "header capsule",
    ),
    summaryCt: withinCapsuleBound(
      await aeadSeal(
        input.key,
        encodeSummary({
          v: 1,
          title: input.header.title,
          occurredOn: input.header.occurredOn,
          totalCents: summaryTotal(lineTotals, input.header),
        }),
        summaryAad(roomId),
      ),
      "summary capsule",
    ),
    items: sealedItems,
    people: sealedPeople,
  };
}

export async function sealRoomPerson(input: {
  roomId: string;
  slotId: string;
  key: CryptoKey;
  person: RoomPersonV1;
}): Promise<Uint8Array> {
  const aad = personAad(scopeUuid(input.roomId, "roomId"), scopeUuid(input.slotId, "slotId"));
  return withinCapsuleBound(await aeadSeal(input.key, encodePerson(input.person), aad), "person capsule");
}

export async function openRoomHeader(input: { roomId: string; key: CryptoKey; ct: Uint8Array }): Promise<RoomHeader> {
  const aad = headerAad(scopeUuid(input.roomId, "roomId"));
  return decodeHeaderRecord(await openDraftCapsule(input.key, input.ct, aad, HEADER_KEYS, "room draft header"));
}

export async function openRoomItem(input: {
  roomId: string;
  itemId: string;
  ordinal: number;
  quantityMilliunits: number;
  key: CryptoKey;
  ct: Uint8Array;
}): Promise<RoomItemV1> {
  const roomId = scopeUuid(input.roomId, "roomId");
  const itemId = scopeUuid(input.itemId, "itemId");
  if (
    typeof input.ordinal !== "number" ||
    !Number.isInteger(input.ordinal) ||
    input.ordinal < 0 ||
    input.ordinal >= MAX_ITEMS
  ) {
    throw new CryptoError("malformed", "ordinal is out of bounds");
  }
  const quantityMilliunits = requireQuantity(input.quantityMilliunits);
  const item = decodeItemRecord(
    await openDraftCapsule(
      input.key,
      input.ct,
      itemAad(roomId, itemId, input.ordinal, quantityMilliunits),
      ITEM_KEYS,
      "room draft item",
    ),
  );
  if (item.quantityMilliunits !== quantityMilliunits) {
    throw new CryptoError("malformed", "item quantity does not match its scope");
  }
  return item;
}

export async function openRoomPerson(input: {
  roomId: string;
  slotId: string;
  key: CryptoKey;
  ct: Uint8Array;
}): Promise<RoomPersonV1> {
  const aad = personAad(scopeUuid(input.roomId, "roomId"), scopeUuid(input.slotId, "slotId"));
  return decodePersonRecord(await openDraftCapsule(input.key, input.ct, aad, PERSON_KEYS, "room draft person"));
}

export async function openRoomSummary(input: {
  roomId: string;
  key: CryptoKey;
  ct: Uint8Array;
}): Promise<RoomSummaryV1> {
  const aad = summaryAad(scopeUuid(input.roomId, "roomId"));
  return decodeSummaryRecord(await openDraftCapsule(input.key, input.ct, aad, SUMMARY_KEYS, "room draft summary"));
}

import type { AssignmentItemSplitMode, AssignmentRoomItem } from "@/types/assignment-room";
import type { ExpenseItemAssignmentPayload, ExpenseItemPayload } from "@/types/ledger";

/**
 * How receipt lines become room items.
 *
 * A `shared` item is one thing: whoever is on it splits it. A line of a few
 * units becomes one shared item per unit, so each unit has its own people.
 * A long line stays one `per_unit` item that people count into.
 */

/** Lines of this many units or more are counted instead of listed one by one. */
export const COUNTED_FROM_UNITS = 7;
const MAX_ROOM_ITEMS = 100;
const UNIT_MILLIUNITS = 1_000;

export type RoomItemInput = ExpenseItemPayload & { splitMode: AssignmentItemSplitMode };

interface ReceiptLine {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  icon?: string;
}

function wholeUnits(quantityMilliunits: number): number | null {
  return quantityMilliunits % UNIT_MILLIUNITS === 0 ? quantityMilliunits / UNIT_MILLIUNITS : null;
}

export function roomItemsFromReceipt(lines: readonly ReceiptLine[]): RoomItemInput[] {
  let spare = MAX_ROOM_ITEMS - lines.length;
  return lines.flatMap((line): RoomItemInput[] => {
    const item = {
      description: line.description,
      quantityMilliunits: line.quantity,
      unitPriceCents: line.unitPriceCents,
      totalPriceCents: line.totalCents,
      icon: line.icon,
    };
    const units = wholeUnits(line.quantity);
    if (units !== null && units >= COUNTED_FROM_UNITS) return [{ ...item, splitMode: "per_unit" }];
    if (units === null || units === 1) return [{ ...item, splitMode: "shared" }];
    if (units - 1 > spare || line.unitPriceCents * units !== line.totalCents) return [{ ...item, splitMode: "per_unit" }];
    spare -= units - 1;
    const unit: RoomItemInput = {
      ...item,
      quantityMilliunits: UNIT_MILLIUNITS,
      totalPriceCents: line.unitPriceCents,
      splitMode: "shared",
    };
    return Array.from({ length: units }, () => unit);
  });
}

function isUnitOf(first: AssignmentRoomItem, next: AssignmentRoomItem): boolean {
  return first.splitMode === "shared" && next.splitMode === "shared"
    && first.quantityMilliunits === UNIT_MILLIUNITS && next.quantityMilliunits === UNIT_MILLIUNITS
    && first.description === next.description && first.unitPriceCents === next.unitPriceCents
    && (first.icon ?? "") === (next.icon ?? "");
}

/** One entry per line on screen: neighbouring units of the same thing are one line. */
export function groupRoomLines(items: readonly AssignmentRoomItem[]): AssignmentRoomItem[][] {
  const lines: AssignmentRoomItem[][] = [];
  for (const item of [...items].sort((a, b) => a.ordinal - b.ordinal)) {
    const line = lines.at(-1);
    if (line && isUnitOf(line[0], item)) line.push(item);
    else lines.push([item]);
  }
  return lines;
}

/** Folds units back into one bill line, so the bill reads like the receipt. */
export function mergeUnitLines(
  lines: readonly (readonly AssignmentRoomItem[])[],
  itemIds: readonly string[],
  items: readonly ExpenseItemPayload[],
  assignments: readonly ExpenseItemAssignmentPayload[],
): { items: ExpenseItemPayload[]; itemAssignments: ExpenseItemAssignmentPayload[] } {
  const merged: ExpenseItemPayload[] = [];
  const itemAssignments: ExpenseItemAssignmentPayload[] = [];
  for (const line of lines) {
    const indexes = line.map(({ id }) => itemIds.indexOf(id));
    const first = items[indexes[0]];
    const cents = new Map<number, number>();
    for (const index of indexes) {
      for (const row of assignments) {
        if (row.itemIndex === index) cents.set(row.participantIndex, (cents.get(row.participantIndex) ?? 0) + row.amountCents);
      }
    }
    for (const [participantIndex, amountCents] of [...cents].sort(([a], [b]) => a - b)) {
      itemAssignments.push({ itemIndex: merged.length, participantIndex, amountCents });
    }
    merged.push(indexes.length === 1 ? first : {
      ...first,
      quantityMilliunits: indexes.length * UNIT_MILLIUNITS,
      totalPriceCents: indexes.reduce((sum, index) => sum + items[index].totalPriceCents, 0),
    });
  }
  return { items: merged, itemAssignments };
}

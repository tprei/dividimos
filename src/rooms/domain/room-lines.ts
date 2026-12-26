import { hasSeveralUnits, type ClaimMode } from "@/expenses/domain/claim-mode";
import { MAX_EXPENSE_ITEMS } from "@/expenses/domain/expense-money";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { ExpenseItemAssignmentPayload, ExpenseItemPayload } from "@/ledger/domain/expense-record";
import type { CreateRoomInput, RoomItem } from "@/rooms/domain/room";

export type RoomItemDraft = CreateRoomInput["items"][number];

export type RoomLine =
  | { kind: "single"; item: RoomItem }
  | { kind: "units"; items: readonly RoomItem[] }
  | { kind: "tally"; item: RoomItem; units: number };

const ONE_UNIT_MILLIUNITS = 1_000;
const MOST_UNITS_OPENED_APART = 6;

export function roomTitleOf(receipt: Pick<ScannedReceipt, "merchant">): string {
  return receipt.merchant?.trim() || "Conta compartilhada";
}

export function roomItemsFromReceipt(
  lines: readonly ExpenseItemPayload[],
  modes: readonly (ClaimMode | null)[],
): RoomItemDraft[] {
  const drafts = lines.map((line, index): RoomItemDraft => ({
    ...line,
    splitMode: hasSeveralUnits(line.quantityMilliunits) ? modes[index] ?? "per_unit" : "shared",
  }));
  const opened = drafts.flatMap((draft): RoomItemDraft[] => {
    const units = draft.quantityMilliunits / ONE_UNIT_MILLIUNITS;
    if (draft.splitMode !== "per_unit" || units > MOST_UNITS_OPENED_APART) return [draft];
    return Array.from({ length: units }, () => ({
      ...draft,
      quantityMilliunits: ONE_UNIT_MILLIUNITS,
      totalPriceCents: draft.unitPriceCents,
      splitMode: "shared",
    }));
  });
  return opened.length > MAX_EXPENSE_ITEMS ? drafts : opened;
}

function isSameUnit(left: ExpenseItemPayload, right: ExpenseItemPayload): boolean {
  return (
    left.quantityMilliunits === ONE_UNIT_MILLIUNITS &&
    right.quantityMilliunits === ONE_UNIT_MILLIUNITS &&
    left.description === right.description &&
    left.unitPriceCents === right.unitPriceCents &&
    left.icon === right.icon
  );
}

function unitRuns<T extends ExpenseItemPayload>(items: readonly T[]): T[][] {
  const runs: T[][] = [];
  for (const item of items) {
    const run = runs.at(-1);
    if (run && isSameUnit(run[0], item)) run.push(item);
    else runs.push([item]);
  }
  return runs;
}

export function roomLines(items: readonly RoomItem[]): RoomLine[] {
  const ordered = [...items].sort((a, b) => a.ordinal - b.ordinal);
  return unitRuns(ordered).map((run): RoomLine => {
    if (run.length > 1) return { kind: "units", items: run };
    const [item] = run;
    return item.splitMode === "per_unit" && hasSeveralUnits(item.quantityMilliunits)
      ? { kind: "tally", item, units: item.quantityMilliunits / ONE_UNIT_MILLIUNITS }
      : { kind: "single", item };
  });
}

export function lineItems(line: RoomLine): readonly RoomItem[] {
  return line.kind === "units" ? line.items : [line.item];
}

export function mergeUnitLines(
  items: readonly ExpenseItemPayload[],
  assignments: readonly ExpenseItemAssignmentPayload[],
): { items: ExpenseItemPayload[]; itemAssignments: ExpenseItemAssignmentPayload[] } {
  const runs = unitRuns(items);
  const mergedIndex = runs.flatMap((run, index) => run.map(() => index));
  const byPlace = new Map<string, ExpenseItemAssignmentPayload>();
  for (const { itemIndex, participantIndex, amountCents } of assignments) {
    const merged = mergedIndex[itemIndex];
    const place = `${merged}:${participantIndex}`;
    const sum = (byPlace.get(place)?.amountCents ?? 0) + amountCents;
    byPlace.set(place, { itemIndex: merged, participantIndex, amountCents: sum });
  }
  return {
    items: runs.map((run) => {
      const [first] = run;
      if (run.length === 1) return first;
      return {
        ...first,
        quantityMilliunits: run.length * ONE_UNIT_MILLIUNITS,
        totalPriceCents: first.unitPriceCents * run.length,
      };
    }),
    itemAssignments: [...byPlace.values()].sort(
      (a, b) => a.itemIndex - b.itemIndex || a.participantIndex - b.participantIndex,
    ),
  };
}

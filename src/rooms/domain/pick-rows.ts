import { formatUnitCount, TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { isEvenSplit } from "@/rooms/domain/claims";
import { freeTicks, itemShares } from "@/rooms/domain/item-edits";
import {
  canTakeFromTally,
  lineHeld,
  pickAction,
  pickLine,
  pickUnit,
  repeatOffer,
  type Pick,
  type PickAction,
  type PickTarget,
  type RepeatOffer,
} from "@/rooms/domain/pick-line";
import type { AssignmentItemShare, RoomItem, RoomView } from "@/rooms/domain/room";
import { lineItems, roomLines, type RoomLine } from "@/rooms/domain/room-lines";
import { capacityTicks, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { activeParticipants } from "@/rooms/domain/room-snapshot";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";

export interface PickFace {
  participantId: string;
  marked: boolean;
}
export interface FaceGroup {
  faces: PickFace[];
  everyone: boolean;
}
export interface SplitPerson extends AssignmentItemShare {
  cents: number;
}
export interface SplitPanelState {
  people: SplitPerson[];
  even: boolean;
}
export type GroupState = { kind: "closed" } | ({ kind: "open" } & SplitPanelState);
export type PickBlock = Extract<Pick, { kind: "refused" }>["reason"] | null;
export interface LineUnit {
  item: RoomItem;
  holders: FaceGroup;
  held: boolean;
  blocked: PickBlock;
  group: GroupState | null;
}
export interface StripUnit {
  faces: PickFace[];
  hasFree: boolean;
}

interface PickRowBase {
  key: string;
  line: RoomLine;
  description: string;
  icon: string | undefined;
  quantityLabel: string | null;
  unitPriceCents: number;
  held: boolean;
  marked: boolean;
  action: PickAction | "open";
  blocked: PickBlock;
  /** Some of the line has no owner. */
  hasFree: boolean;
  /** What nobody owns on items that already have someone. */
  freeCents: number;
  ownCents: number | null;
  repeat: RepeatOffer | null;
}
export type PickRow = PickRowBase &
  (
    | { kind: "single"; item: RoomItem; holders: FaceGroup; group: GroupState | null }
    | { kind: "units"; units: LineUnit[] }
    | {
        kind: "tally";
        item: RoomItem;
        units: number;
        countLabel: string | null;
        canAdd: boolean;
        canTake: boolean;
        holders: FaceGroup;
        strip: StripUnit[];
      }
  );

interface RowContext {
  view: RoomView;
  money: RoomMoneyProjection;
  target: PickTarget;
  openItemId: string | null;
  peopleIds: readonly string[];
}

const FEWEST_PEOPLE_FOR_EVERYONE_ICON = 5;

function centsOf(money: RoomMoneyProjection, itemId: string, participantId: string): number {
  return money.byItem[itemId].claims.find((claim) => claim.participantId === participantId)?.amountCents ?? 0;
}

function faceGroup(
  { target, openItemId, peopleIds }: RowContext,
  shares: readonly AssignmentItemShare[],
): FaceGroup {
  return {
    faces: shares.map(({ participantId }) => ({
      participantId,
      marked: openItemId === null && target.length === 1 && participantId === target[0],
    })),
    everyone: shares.length === peopleIds.length && peopleIds.length >= FEWEST_PEOPLE_FOR_EVERYONE_ICON,
  };
}

function ownCents({ view, money }: RowContext, items: readonly RoomItem[]): number | null {
  if (view.role === "host") return null;
  const self = view.room.selfParticipantId;
  const own = items.filter((item) => itemShares(view.room, item.id).some((share) => share.participantId === self));
  return own.length === 0 ? null : own.reduce((sum, item) => sum + centsOf(money, item.id, self), 0);
}

function groupState(
  { view, money, openItemId }: RowContext,
  item: RoomItem,
  shares: readonly AssignmentItemShare[],
): GroupState | null {
  if (view.role !== "host") return null;
  if (item.id !== openItemId) return shares.length < 2 ? null : { kind: "closed" };
  return {
    kind: "open",
    people: shares.map((share) => ({ ...share, cents: centsOf(money, item.id, share.participantId) })),
    even: shares.length < 2 || isEvenSplit(capacityTicks(item), shares),
  };
}

function lineUnit(context: RowContext, item: RoomItem): LineUnit {
  const { view, target } = context;
  const shares = itemShares(view.room, item.id);
  return {
    item,
    holders: faceGroup(context, shares),
    held: lineHeld(view.room, { kind: "single", item }, target),
    blocked: blockedBy(pickUnit(view, item, target)),
    group: groupState(context, item, shares),
  };
}

function quantityLabel(line: RoomLine): string | null {
  if (line.kind === "units") return String(line.items.length);
  const { quantityMilliunits } = line.item;
  return quantityMilliunits === 1_000 ? null : formatExpenseQuantity(quantityMilliunits as ExpenseQuantity);
}

function blockedBy(pick: Pick): PickBlock {
  return pick.kind === "refused" ? pick.reason : null;
}

function stripUnits(faces: readonly PickFace[], shares: readonly AssignmentItemShare[], units: number): StripUnit[] {
  const whole = shares.flatMap(({ ticks }, index) =>
    Array.from({ length: Math.floor(ticks / TICKS_PER_UNIT) }, (): StripUnit => ({ faces: [faces[index]], hasFree: false })),
  );
  const sharing = faces.filter((_, index) => shares[index].ticks % TICKS_PER_UNIT > 0);
  const sharedTicks = shares.reduce((sum, { ticks }) => sum + (ticks % TICKS_PER_UNIT), 0);
  const shared = Array.from(
    { length: Math.ceil(sharedTicks / TICKS_PER_UNIT) },
    (_, index): StripUnit => ({ faces: sharing, hasFree: (index + 1) * TICKS_PER_UNIT > sharedTicks }),
  );
  const empty = Array.from(
    { length: units - whole.length - shared.length },
    (): StripUnit => ({ faces: [], hasFree: true }),
  );
  return [...whole, ...shared, ...empty];
}

function pickRow(context: RowContext, line: RoomLine): PickRow {
  const { view, money, target, openItemId } = context;
  const { room } = view;
  const held = lineHeld(room, line, target);
  const items = lineItems(line);
  const [first] = items;
  const freeCents = items.reduce(
    (sum, item) => (itemShares(room, item.id).length > 0 ? sum + money.byItem[item.id].unclaimedCents : sum),
    0,
  );
  const base: PickRowBase = {
    key: first.id,
    line,
    description: first.description,
    icon: first.icon,
    quantityLabel: quantityLabel(line),
    unitPriceCents: first.unitPriceCents,
    held,
    marked: held && target.length === 1 && openItemId === null,
    action: pickAction(room, line, target),
    blocked: blockedBy(pickLine(view, line, target)),
    hasFree: items.some((item) => freeTicks(room, item) > 0),
    freeCents,
    ownCents: ownCents(context, items),
    repeat: repeatOffer(room, line, target),
  };
  switch (line.kind) {
    case "single": {
      const shares = itemShares(room, line.item.id);
      const group = groupState(context, line.item, shares);
      return {
        ...base,
        kind: "single",
        action: held && group?.kind === "closed" ? "open" : base.action,
        item: line.item,
        holders: faceGroup(context, shares),
        group,
      };
    }
    case "units":
      return {
        ...base,
        kind: "units",
        units: line.items.map((item) => lineUnit(context, item)),
      };
    case "tally": {
      const shares = itemShares(room, line.item.id);
      const own =
        target.length === 1 ? shares.find((share) => share.participantId === target[0])?.ticks : undefined;
      const holders = faceGroup(context, shares);
      return {
        ...base,
        kind: "tally",
        item: line.item,
        units: line.units,
        countLabel: own === undefined ? null : formatUnitCount(own),
        canAdd: freeTicks(room, line.item) > 0,
        canTake: canTakeFromTally(room, line.item, target),
        holders,
        strip: stripUnits(holders.faces, shares, line.units),
      };
    }
  }
}

function wholeWhileOpen(line: RoomLine, openItemId: string | null): RoomLine {
  return line.kind === "tally" && line.item.id === openItemId ? { kind: "single", item: line.item } : line;
}

export function pickRows(
  view: RoomView,
  money: RoomMoneyProjection,
  target: PickTarget,
  openItemId: string | null = null,
): PickRow[] {
  const peopleIds = activeParticipants(view.room).map(({ id }) => id);
  const context: RowContext = { view, money, target, openItemId, peopleIds };
  return roomLines(view.room.items).map((line) => pickRow(context, wholeWhileOpen(line, openItemId)));
}

export function unownedCents(money: RoomMoneyProjection): number {
  return Object.values(money.byParticipant).reduce((rest, person) => rest - person.withFeeCents, money.totalCents);
}

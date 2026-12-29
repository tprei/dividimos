import { hasSeveralUnits } from "@/expenses/domain/claim-mode";
import { formatRoomTicks, TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { isEvenSplit, shareToPercent } from "@/rooms/domain/claims";
import { freeTicks, itemShares } from "@/rooms/domain/item-edits";
import { lineHeld, pickAction, pickLine, pickUnit, type Pick, type PickAction, type PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { AssignmentItemShare, RoomItem, RoomView } from "@/rooms/domain/room";
import { lineItems, roomLines, type RoomLine } from "@/rooms/domain/room-lines";
import { capacityTicks, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { activeParticipants } from "@/rooms/domain/room-snapshot";
import { partsOf } from "@/rooms/domain/old-board/split-parts";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";

export interface PickFace {
  participantId: string;
  marked: boolean;
}
export interface FaceGroup {
  faces: PickFace[];
  everyone: boolean;
}
export interface RowShare {
  cents: number;
  participantId: string | null;
}
export interface SplitPerson {
  participantId: string;
  cents: number;
  percent: number;
  parts: number;
}
export interface SplitPanelState {
  people: SplitPerson[];
  even: boolean;
}
export type PickBlock = Extract<Pick, { kind: "refused" }>["reason"] | null;

interface PickRowBase {
  key: string;
  line: RoomLine;
  description: string;
  icon: string | undefined;
  quantityLabel: string | null;
  unitPriceCents: number;
  held: boolean;
  action: PickAction;
  blocked: PickBlock;
  /** Some of the line has no owner. */
  hasFree: boolean;
  /** What nobody owns on items that already have someone. */
  freeCents: number;
}
export type PickRow = PickRowBase &
  (
    | { kind: "single"; item: RoomItem; holders: FaceGroup; share: RowShare | null; split: SplitPanelState | null }
    | {
        kind: "units";
        units: Array<{ item: RoomItem; holders: FaceGroup; held: boolean; blocked: PickBlock }>;
        together: FaceGroup | null;
      }
    | {
        kind: "tally";
        item: RoomItem;
        units: number;
        countLabel: string | null;
        canAdd: boolean;
        filled: boolean;
        holders: FaceGroup;
        strip: PickFace[];
        freeSlots: number;
      }
  );

interface RowContext {
  view: RoomView;
  money: RoomMoneyProjection;
  target: PickTarget;
  peopleCount: number;
}

function faceGroup({ target, peopleCount }: RowContext, shares: readonly AssignmentItemShare[]): FaceGroup {
  const full = shares.length === peopleCount;
  return {
    faces: shares.map(({ participantId }) => ({
      participantId,
      marked: target.kind === "person" ? participantId === target.participantId : full,
    })),
    everyone: full && peopleCount > 2,
  };
}

function rowShare(
  { view, money, target }: RowContext,
  item: RoomItem,
  shares: readonly AssignmentItemShare[],
): RowShare | null {
  if (shares.length < 2) return null;
  const claims = money.byItem[item.id].claims;
  const of = (participantId: string) => claims.find((claim) => claim.participantId === participantId);
  if (target.kind === "person") {
    const claim = of(target.participantId);
    return claim ? { cents: claim.amountCents, participantId: target.participantId } : null;
  }
  const [first] = claims;
  if (claims.every((claim) => claim.amountCents === first.amountCents)) {
    return { cents: first.amountCents, participantId: null };
  }
  const own = of(view.room.selfParticipantId);
  return own ? { cents: own.amountCents, participantId: view.room.selfParticipantId } : null;
}

function splitPanel(
  { view, money }: RowContext,
  item: RoomItem,
  shares: readonly AssignmentItemShare[],
): SplitPanelState | null {
  if (view.role !== "host" || shares.length < 2 || hasSeveralUnits(item.quantityMilliunits)) return null;
  const capacity = capacityTicks(item);
  const parts = partsOf(shares);
  return {
    people: shares.map(({ participantId, ticks }, index) => ({
      participantId,
      cents: money.byItem[item.id].claims.find((claim) => claim.participantId === participantId)?.amountCents ?? 0,
      percent: shareToPercent(capacity, ticks),
      parts: parts[index],
    })),
    even: isEvenSplit(capacity, shares),
  };
}

function togetherGroup(context: RowContext, items: readonly RoomItem[]): FaceGroup | null {
  const [first, ...rest] = items.map((item) => itemShares(context.view.room, item.id));
  if (first.length < 2) return null;
  const ids = new Set(first.map((share) => share.participantId));
  const alike = rest.every(
    (shares) => shares.length === ids.size && shares.every((share) => ids.has(share.participantId)),
  );
  return alike ? faceGroup(context, first) : null;
}

function quantityLabel(line: RoomLine): string | null {
  if (line.kind === "units") return String(line.items.length);
  const { quantityMilliunits } = line.item;
  return quantityMilliunits === 1_000 ? null : formatExpenseQuantity(quantityMilliunits as ExpenseQuantity);
}

function blockedBy(pick: Pick): PickBlock {
  return pick.kind === "refused" ? pick.reason : null;
}

/** One slot per unit nobody can still take, shared out by who holds the most of each. */
function stripFaces(faces: readonly PickFace[], shares: readonly AssignmentItemShare[], slots: number): PickFace[] {
  const counts = shares.map(({ ticks }) => Math.floor(ticks / TICKS_PER_UNIT));
  let left = counts.reduce((rest, count) => rest - count, slots);
  const byRemainder = shares
    .map(({ ticks }, index) => ({ index, remainder: ticks % TICKS_PER_UNIT }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    counts[index] += 1;
    left -= 1;
  }
  return faces.flatMap((face, index) => Array.from({ length: counts[index] }, () => face)).slice(0, slots);
}

function pickRow(context: RowContext, line: RoomLine): PickRow {
  const { view, money, target } = context;
  const { room } = view;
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
    held: lineHeld(room, line, target),
    action: pickAction(room, line, target),
    blocked: blockedBy(pickLine(view, line, target)),
    hasFree: items.some((item) => freeTicks(room, item) > 0),
    freeCents,
  };
  switch (line.kind) {
    case "single": {
      const shares = itemShares(room, line.item.id);
      return {
        ...base,
        kind: "single",
        item: line.item,
        holders: faceGroup(context, shares),
        share: rowShare(context, line.item, shares),
        split: splitPanel(context, line.item, shares),
      };
    }
    case "units":
      return {
        ...base,
        kind: "units",
        units: line.items.map((item) => ({
          item,
          holders: faceGroup(context, itemShares(room, item.id)),
          held: lineHeld(room, { kind: "single", item }, target),
          blocked: blockedBy(pickUnit(view, item, target)),
        })),
        together: togetherGroup(context, line.items),
      };
    case "tally": {
      const shares = itemShares(room, line.item.id);
      const own =
        target.kind === "person"
          ? shares.find((share) => share.participantId === target.participantId)?.ticks
          : undefined;
      const holders = faceGroup(context, shares);
      const free = freeTicks(room, line.item);
      const freeSlots = Math.ceil(free / TICKS_PER_UNIT);
      return {
        ...base,
        kind: "tally",
        item: line.item,
        units: line.units,
        countLabel: own === undefined ? null : formatRoomTicks(own),
        canAdd: free > 0,
        filled: base.held,
        holders,
        strip: stripFaces(holders.faces, shares, line.units - freeSlots),
        freeSlots,
      };
    }
  }
}

export function pickRows(view: RoomView, money: RoomMoneyProjection, target: PickTarget): PickRow[] {
  const context: RowContext = { view, money, target, peopleCount: activeParticipants(view.room).length };
  return roomLines(view.room.items).map((line) => pickRow(context, line));
}

export function unownedCents(money: RoomMoneyProjection): number {
  return Object.values(money.byParticipant).reduce((rest, person) => rest - person.withFeeCents, money.totalCents);
}

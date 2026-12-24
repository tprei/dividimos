import { ROOM_TICKS_PER_MILLIUNIT } from "@/rooms/domain/claim-ticks";
import { shareToPercent } from "@/rooms/domain/claims";
import type { RoomClaim, RoomItem, RoomParticipant, RoomSnapshot } from "@/rooms/domain/room";
import { explainItemAmount, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import type { AmountExplanation } from "@/expenses/domain/amount-explanation";
import { groupBy } from "@/shared/kernel/group-by";

export interface ItemHolding {
  participant: RoomParticipant;
  ticks: number;
}

/** One item of the room and who has it. */
export interface BoardRow {
  item: RoomItem;
  claims: RoomClaim[];
  /** Claims in the order people joined. */
  holdings: ItemHolding[];
  ownTicks: number;
  availableTicks: number;
}

export function boardRows(
  room: RoomSnapshot,
  people: readonly RoomParticipant[],
  money: RoomMoneyProjection | null,
): BoardRow[] {
  const activeIds = new Set(people.map(({ id }) => id));
  const claimsByItem = groupBy(
    room.claims.filter(({ participantId }) => activeIds.has(participantId)),
    ({ itemId }) => itemId,
  );
  return [...room.items]
    .sort((left, right) => left.ordinal - right.ordinal)
    .map((item) => {
      const claims = claimsByItem.get(item.id) ?? [];
      const ticksByParticipant = new Map(claims.map(({ participantId, ticks }) => [participantId, ticks]));
      return {
        item,
        claims,
        holdings: people.flatMap((participant) => {
          const ticks = ticksByParticipant.get(participant.id);
          return ticks === undefined ? [] : [{ participant, ticks }];
        }),
        ownTicks: ticksByParticipant.get(room.selfParticipantId) ?? 0,
        availableTicks: money?.byItem[item.id].remainingTicks ?? 0,
      };
    });
}

export interface RoomItemOwner extends ItemHolding {
  /** Where this person's slice of the ring starts and how much it covers. */
  ringStartPercent: number;
  ringPercent: number;
}

export function itemOwners({ item, holdings }: BoardRow): RoomItemOwner[] {
  let ringStartPercent = 0;
  return holdings.map(({ participant, ticks }) => {
    const ringPercent = shareToPercent(item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT, ticks);
    const owner = { participant, ticks, ringPercent, ringStartPercent };
    ringStartPercent += ringPercent;
    return owner;
  });
}

export function itemAmount(
  room: RoomSnapshot,
  itemId: string,
  participantId: string,
  money: RoomMoneyProjection | null,
): AmountExplanation | null {
  if (!money) return null;
  const result = explainItemAmount(room, itemId, participantId, money);
  return result.ok ? result.value : null;
}

export interface RoomShareAmount {
  explanation: AmountExplanation;
  memberIds: readonly string[];
}

/** The amounts of a shared item, one per group of people who pay the same. */
export function sharedAmounts(
  room: RoomSnapshot,
  itemId: string,
  money: RoomMoneyProjection | null,
): RoomShareAmount[] {
  const groups = groupBy(money?.byItem[itemId]?.claims ?? [], ({ amountCents }) => amountCents);
  return [...groups.values()].flatMap((claims) => {
    const memberIds = claims.map(({ participantId }) => participantId);
    const explanation = itemAmount(room, itemId, memberIds[0], money);
    return explanation ? [{ explanation, memberIds }] : [];
  });
}

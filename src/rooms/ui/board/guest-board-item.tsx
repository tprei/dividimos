import type { BoardRow } from "@/rooms/domain/board-rows";
import { itemAmount } from "@/rooms/domain/board-rows";
import { isPartialUnitClaim } from "@/rooms/domain/claim-quantity";
import type { RoomSnapshot } from "@/rooms/domain/room";
import type { RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { RoomItemRow } from "@/rooms/ui/board/room-item-row";
import { RoomSharedItem } from "@/rooms/ui/board/room-shared-item";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

export type BoardItemProps = {
  row: BoardRow;
  room: RoomSnapshot;
  money: RoomMoneyProjection | null;
  people: RoomPeople;
  showIcon: boolean;
  pending: boolean;
  /** The room accepts changes from this viewer. */
  editable: boolean;
  onShareMember: (itemId: string, participantId: string, member: boolean) => void;
};

type GuestBoardItemProps = BoardItemProps & {
  error: string | null;
  onClaim: (itemId: string, participantId: string, ticks: number, expectedItemRevision: number) => Promise<boolean>;
};

export function GuestBoardItem({
  row,
  room,
  money,
  people,
  showIcon,
  pending,
  editable,
  error,
  onShareMember,
  onClaim,
}: GuestBoardItemProps) {
  const { item, holdings, ownTicks, availableTicks } = row;
  const { selfParticipantId } = room;
  const disabled = !editable || !money;
  if (item.splitMode === "shared") {
    return (
      <RoomSharedItem
        role="participant"
        item={item}
        members={holdings.map(({ participant }) => participant)}
        people={people.byId}
        selfParticipantId={selfParticipantId}
        pending={pending}
        showIcon={showIcon}
        disabled={disabled}
        amount={itemAmount(room, item.id, selfParticipantId, money)}
        error={error}
        onMembershipChange={onShareMember}
      />
    );
  }
  return (
    <RoomItemRow
      role="participant"
      item={item}
      showIcon={showIcon}
      availableTicks={availableTicks}
      pending={pending}
      disabled={disabled}
      ownTicks={ownTicks}
      amount={isPartialUnitClaim(ownTicks) ? itemAmount(room, item.id, selfParticipantId, money) : null}
      error={error}
      onClaim={(itemId, ticks) => {
        void onClaim(itemId, selfParticipantId, ticks, item.revision);
      }}
    />
  );
}

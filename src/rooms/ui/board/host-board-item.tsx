import { itemAmount, itemOwners, sharedAmounts } from "@/rooms/domain/board-rows";
import { formatRoomTicks } from "@/rooms/domain/claim-quantity";
import { ROOM_TICKS_PER_MILLIUNIT } from "@/rooms/domain/claim-ticks";
import { previewItemSplitCents } from "@/rooms/domain/room-preview";
import type { BoardItemProps } from "@/rooms/ui/board/guest-board-item";
import { RoomItemRow } from "@/rooms/ui/board/room-item-row";
import { RoomItemSplit } from "@/rooms/ui/split/room-item-split";
import { RoomSharedItem } from "@/rooms/ui/board/room-shared-item";
import type { BoardEditing } from "@/rooms/ui/board/use-board-editing";

type HostBoardItemProps = BoardItemProps & {
  editing: BoardEditing;
  splitError: string | null;
  onDismissSplitError: () => void;
};

export function HostBoardItem({
  row,
  room,
  money,
  people,
  showIcon,
  pending,
  editable,
  editing,
  splitError,
  onShareMember,
  onDismissSplitError,
}: HostBoardItemProps) {
  const { item, claims, holdings, availableTicks } = row;
  const menu = {
    menuTriggerId: editing.menuTriggerId(item.id),
    switching: editing.isSwitching(item.id),
    onSwitchMode: (mode: typeof item.splitMode) => editing.switchMode(item, mode),
    onAdjustValues: () => editing.adjustValues(item),
  };

  if (item.splitMode === "shared") {
    return (
      <RoomSharedItem
        role="host"
        item={item}
        members={holdings.map(({ participant }) => participant)}
        people={people.byId}
        selfParticipantId={room.selfParticipantId}
        pending={pending}
        showIcon={showIcon}
        disabled={!editable}
        participants={people.active}
        amounts={sharedAmounts(room, item.id, money)}
        onMembershipChange={onShareMember}
        {...menu}
      />
    );
  }

  const editor = editing.editingItemId === item.id && (
    <RoomItemSplit
      item={item}
      participants={people.active}
      claims={claims}
      selfParticipantId={room.selfParticipantId}
      labels={people.labels}
      focusParticipantId={claims[0]?.participantId ?? null}
      pending={pending}
      disabled={!editable}
      error={splitError}
      previewCents={(shares) => {
        const preview = previewItemSplitCents(room, item.id, shares);
        return preview.ok ? preview.value : null;
      }}
      onSave={(shares, revision) => editing.save(item.id, shares, revision)}
      onDirtyChange={(dirty) => editing.setDirty(item.id, dirty)}
      onDismissError={() => {
        if (splitError !== null) onDismissSplitError();
      }}
      onClose={() => editing.close(item.id, true)}
    />
  );
  return (
    <RoomItemRow
      role="host"
      item={item}
      showIcon={showIcon}
      availableTicks={availableTicks}
      pending={pending}
      disabled={!editable}
      owners={itemOwners(row)}
      quantityLabel={formatRoomTicks(item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT)}
      people={people.byId}
      explainOwnerAmount={(id) => itemAmount(room, item.id, id, money)}
      expanded={editing.isExpanded(item.id)}
      editor={editor}
      disclosureId={editing.disclosureId(item.id)}
      onToggleDetails={() => editing.toggleDetails(item.id)}
      {...menu}
    />
  );
}

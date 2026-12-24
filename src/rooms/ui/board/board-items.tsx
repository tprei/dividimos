import { isItemIcon } from "@/expenses/domain/item-icons";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { SplitModeTag } from "@/expenses/ui/split-mode-tag";
import type { BoardRow } from "@/rooms/domain/board-rows";
import type { RoomView } from "@/rooms/domain/room";
import type { RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { GuestBoardItem } from "@/rooms/ui/board/guest-board-item";
import { HostBoardItem } from "@/rooms/ui/board/host-board-item";
import type { RoomBoardProps } from "@/rooms/ui/board/room-board";
import type { BoardEditing } from "@/rooms/ui/board/use-board-editing";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

const SPLIT_MODES: readonly ClaimMode[] = ["shared", "per_unit"];

type BoardItemsProps = {
  boardId: string;
  view: RoomView;
  rows: readonly BoardRow[];
  money: RoomMoneyProjection | null;
  people: RoomPeople;
  editing: BoardEditing;
  editable: boolean;
} & Pick<
  RoomBoardProps,
  "pendingItemIds" | "claimError" | "splitError" | "onClaim" | "onShareMember" | "onDismissSplitError"
>;

export function BoardItems({
  boardId,
  view,
  rows,
  money,
  people,
  editing,
  editable,
  pendingItemIds,
  claimError,
  splitError,
  onClaim,
  onShareMember,
  onDismissSplitError,
}: BoardItemsProps) {
  const { room, role } = view;
  const showIcon = room.items.some((item) => isItemIcon(item.icon));

  function boardItem(row: BoardRow) {
    const { id } = row.item;
    const item = { row, room, money, people, showIcon, pending: pendingItemIds.includes(id), editable, onShareMember };
    if (role === "host") {
      return (
        <HostBoardItem
          key={id}
          {...item}
          editing={editing}
          splitError={splitError?.itemId === id ? splitError.message : null}
          onDismissSplitError={onDismissSplitError}
        />
      );
    }
    const refused = claimError?.itemId === id && claimError.participantId === room.selfParticipantId;
    return <GuestBoardItem key={id} {...item} error={refused ? claimError.message : null} onClaim={onClaim} />;
  }

  return (
    <>
      {SPLIT_MODES.map((splitMode) => {
        const modeRows = rows.filter(({ item }) => item.splitMode === splitMode);
        if (modeRows.length === 0) return null;
        const headingId = `${boardId}-${splitMode}`;
        return (
          <section key={splitMode} aria-labelledby={headingId} className="space-y-2">
            <h2 id={headingId} className="px-1 text-sm"><SplitModeTag mode={splitMode} /></h2>
            <ul className="divide-y rounded-2xl border bg-card">{modeRows.map(boardItem)}</ul>
          </section>
        );
      })}
      {rows.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Esta sala não tem itens.</p>}
    </>
  );
}

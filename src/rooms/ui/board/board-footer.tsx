import { ComputedAmount } from "@/expenses/ui/division/computed-amount";
import type { RoomView } from "@/rooms/domain/room";
import { roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { explainParticipantTotal, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import type { RoomBoardProps } from "@/rooms/ui/board/room-board";
import { RoomDoneToggle } from "@/rooms/ui/board/room-done-toggle";
import { RoomFooter } from "@/rooms/ui/board/room-footer";
import { RoomHostControls } from "@/rooms/ui/board/room-host-controls";
import { RoomNotice } from "@/rooms/ui/board/room-notice";
import type { BoardEditing } from "@/rooms/ui/board/use-board-editing";

type BoardFooterProps = {
  view: RoomView;
  money: RoomMoneyProjection | null;
  editing: BoardEditing;
  editable: boolean;
  hostControlsDisabled: boolean;
} & Pick<
  RoomBoardProps,
  "notice" | "closePending" | "donePending" | "onReview" | "onReviewLeftovers" | "onDoneChange" | "onClose"
>;

export function BoardFooter({
  view,
  money,
  editing,
  editable,
  hostControlsDisabled,
  notice,
  closePending = false,
  donePending = false,
  onReview,
  onReviewLeftovers,
  onDoneChange,
  onClose,
}: BoardFooterProps) {
  const { room, role } = view;
  const leftoverItemCount = roomLeftoverItems(room).length;
  const self = room.participants.find(({ id }) => id === room.selfParticipantId);
  const total = role === "participant" && money ? explainParticipantTotal(room, room.selfParticipantId, money) : null;

  /** The notice may undo a change on the item being edited, so that editor closes first. */
  function runNoticeAction(action: () => void) {
    const itemId = editing.editingItemId;
    if (itemId === null || itemId !== notice?.itemId) {
      action();
      return;
    }
    void editing.leave(() => {
      editing.close(itemId);
      action();
    }, itemId);
  }

  return (
    <div className="sticky bottom-0 z-10">
      {notice && (
        <div className="mx-auto max-w-lg px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
          {notice.onAction ? (
            <RoomNotice key={notice.id} {...notice} onAction={() => runNoticeAction(notice.onAction)} />
          ) : (
            <RoomNotice key={notice.id} {...notice} />
          )}
        </div>
      )}
      {role === "host" && editing.idle && (
        <RoomHostControls
          totalCents={room.totalCents}
          leftoverItemCount={leftoverItemCount}
          complete={money !== null && leftoverItemCount === 0 && room.items.length > 0}
          closed={room.status === "closed"}
          disabled={hostControlsDisabled}
          closePending={closePending}
          onReviewLeftovers={() => void editing.leave(onReviewLeftovers)}
          onReturnToReview={onReview ? () => void editing.leave(onReview) : undefined}
          onClose={() => void editing.leave(onClose)}
        />
      )}
      {total?.ok && (
        <RoomFooter
          summary={<><p className="text-xs text-muted-foreground">Sua parte</p><ComputedAmount size="lg" cents={total.value.resultCents} explanation={total.value} label="Sua parte" /></>}
          action={room.status === "open" ? <RoomDoneToggle done={self?.done === true && !self.removed} disabled={!editable} pending={donePending} onDoneChange={onDoneChange} /> : undefined}
        />
      )}
    </div>
  );
}

import { getRoomJoinToken } from "@/rooms/application/room-invite";
import type { RoomView } from "@/rooms/domain/room";
import { buildRoomUrl } from "@/rooms/domain/room-link";
import { RoomBoard, type RoomBoardPicks } from "@/rooms/ui/old-board/room-board";
import type { RoomBoardNotice } from "@/rooms/ui/old-board/room-notice";
import type { RoomActions } from "./use-room-actions";
import type { RoomEntry } from "./use-room-entry";

function joinUrlOf(roomId: string, view: RoomView): string | null {
  if (view.role !== "host") return null;
  try {
    const token = getRoomJoinToken(roomId);
    return token ? buildRoomUrl(roomId, token) : null;
  } catch {
    return null;
  }
}

type RoomClaimingProps = {
  roomId: string;
  view: RoomView;
  room: RoomEntry;
  picks: RoomBoardPicks;
  actions: RoomActions;
  notice: RoomBoardNotice | null;
  onBack: (() => void) | undefined;
  onReview: (() => void) | undefined;
  onCreateBill: () => void;
};

export function RoomClaiming({ roomId, view, room, picks, actions, notice, onBack, onReview, onCreateBill }: RoomClaimingProps) {
  const { connected, entry, pageError } = room;
  return (
    <>
      {pageError && <p role="alert" className="mx-auto mt-3 max-w-2xl rounded-xl border px-4 py-3 text-sm text-destructive-text">{pageError}</p>}
      <RoomBoard
        view={view}
        connected={connected}
        saveStalled={entry?.saveStalled ?? false}
        joinUrl={joinUrlOf(roomId, view)}
        picks={picks}
        activity={entry?.latestActivity ?? null}
        notice={notice}
        removingIds={actions.pendingParticipantIds}
        rotatingInvite={actions.rotatingInvite}
        inviteOpen={room.inviteOpen}
        onInviteOpenChange={room.setInviteOpen}
        inviteError={actions.inviteError}
        closePending={actions.closePending}
        cancelPending={actions.cancelPending}
        donePending={actions.donePending}
        onRotateInvite={actions.rotateInvite}
        onRemoveParticipant={actions.removeParticipant}
        onBack={onBack}
        onReview={onReview}
        onDoneChange={(done) => void actions.markDone(done)}
        onClose={actions.close}
        onCancel={actions.cancel}
        onCreateBill={onCreateBill}
      />
    </>
  );
}

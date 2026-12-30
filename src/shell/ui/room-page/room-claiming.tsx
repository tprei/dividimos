import { getRoomJoinToken } from "@/rooms/application/room-invite";
import type { RoomView } from "@/rooms/domain/room";
import { buildRoomUrl } from "@/rooms/domain/room-link";
import { RoomBoard, type RoomBoardPicks } from "@/rooms/ui/board/room-board";
import type { RoomBoardNotice } from "@/rooms/ui/board/room-notice";
import { RoomGuide } from "@/rooms/ui/guide/room-guide";
import type { RoomActions } from "./use-room-actions";
import type { RoomEntry } from "./use-room-entry";
import type { RoomGuideState } from "./use-room-guide";
import { useRoomNumber } from "./use-room-number";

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
  guide: RoomGuideState;
  notice: RoomBoardNotice | null;
  onBack: (() => void) | undefined;
  onReview: (() => void) | undefined;
  onCreateBill: () => void;
};

export function RoomClaiming({
  roomId,
  view,
  room,
  picks,
  actions,
  guide,
  notice,
  onBack,
  onReview,
  onCreateBill,
}: RoomClaimingProps) {
  const { connected, entry, pageError } = room;
  const joinUrl = joinUrlOf(roomId, view);
  const inviteOpen = room.inviteOpen && !guide.holdsInvite;
  const joinNumber = useRoomNumber(roomId, joinUrl, inviteOpen);
  return (
    <>
      {pageError && (
        <p role="alert" className="mx-auto mt-3 max-w-2xl rounded-xl border px-4 py-3 text-sm text-destructive-text">
          {pageError}
        </p>
      )}
      <RoomBoard
        view={view}
        connected={connected}
        saveStalled={entry?.saveStalled ?? false}
        joinUrl={joinUrl}
        joinNumber={joinNumber}
        picks={picks}
        activity={entry?.latestActivity ?? null}
        notice={notice}
        removingIds={actions.pendingParticipantIds}
        rotatingInvite={actions.rotatingInvite}
        inviteOpen={inviteOpen}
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
        onShowGuide={guide.show}
      />
      <RoomGuide role={view.role} open={guide.open} onClose={guide.close} />
    </>
  );
}

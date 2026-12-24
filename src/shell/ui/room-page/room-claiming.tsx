import { getRoomJoinToken } from "@/rooms/application/room-invite";
import type { RoomView } from "@/rooms/domain/room";
import { buildRoomUrl } from "@/rooms/domain/room-link";
import { RoomBoard } from "@/rooms/ui/board/room-board";
import type { RoomBoardNotice } from "@/rooms/ui/board/room-notice";
import type { RoomActions } from "./use-room-actions";
import type { RoomClaims } from "./use-room-claims";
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
  claims: RoomClaims;
  actions: RoomActions;
  notice: RoomBoardNotice | null;
  onBack: () => void;
  onReview: (() => void) | undefined;
  onReviewLeftovers: () => void;
  onCreateBill: () => void;
};

export function RoomClaiming({
  roomId,
  view,
  room,
  claims,
  actions,
  notice,
  onBack,
  onReview,
  onReviewLeftovers,
  onCreateBill,
}: RoomClaimingProps) {
  const { connected, entry, pageError } = room;
  return (
    <>
      {pageError && <p role="alert" className="mx-auto mt-3 max-w-2xl rounded-xl border px-4 py-3 text-sm text-destructive-text">{pageError}</p>}
      <RoomBoard
        view={view}
        connected={connected}
        joinUrl={joinUrlOf(roomId, view)}
        pendingItemIds={entry?.pendingItemIds ?? []}
        claimError={claims.claimError}
        splitError={claims.splitError}
        activity={entry?.latestActivity ?? null}
        pendingParticipantIds={actions.pendingParticipantIds}
        rotatingInvite={actions.rotatingInvite}
        inviteOpen={room.inviteOpen}
        onInviteOpenChange={room.setInviteOpen}
        inviteError={actions.inviteError}
        closePending={actions.closePending}
        cancelPending={actions.cancelPending}
        onBack={onBack}
        onReview={onReview}
        onClaim={claims.claim}
        onShareMember={(itemId, participantId, member) => void claims.setShareMember(itemId, participantId, member)}
        onSwitchSplitMode={claims.switchMode}
        notice={notice}
        onSplit={claims.split}
        onDismissSplitError={claims.dismissSplitError}
        onRotateInvite={actions.rotateInvite}
        onRemoveParticipant={actions.removeParticipant}
        onClose={actions.close}
        onCancel={actions.cancel}
        onCreateBill={onCreateBill}
        donePending={actions.donePending}
        onReviewLeftovers={onReviewLeftovers}
        onDoneChange={(done) => void actions.markDone(done)}
      />
    </>
  );
}

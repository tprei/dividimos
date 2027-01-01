"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { GuestAnimals } from "@/people/ui/guest-avatar";
import { foundBill } from "@/rooms/application/room-number";
import { RoomJoin } from "@/rooms/ui/join/room-join";
import { RoomSkeleton } from "@/rooms/ui/room-skeleton";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useLeaveScreen } from "@/shared/ui/screen-header-actions";
import { RoomClaiming } from "./room-claiming";
import { RoomFinished } from "./room-finished";
import { RoomReviewing } from "./room-reviewing";
import { RoomLoadError, RoomRefused, RoomUnavailable } from "./room-unavailable";
import { useRoomActions } from "./use-room-actions";
import { useRoomCompletion } from "./use-room-completion";
import { useRoomEntry } from "./use-room-entry";
import { useRoomGuide } from "./use-room-guide";
import { useRoomJoining } from "./use-room-joining";
import { useRoomNotices } from "./use-room-notices";
import { useRoomPicks } from "./use-room-picks";
import { useRoomReview } from "./use-room-review";

interface RoomPageClientProps {
  roomId: string;
}

function RoomPageContent({ roomId }: RoomPageClientProps) {
  const router = useRouter();
  const room = useRoomEntry(roomId);
  const notices = useRoomNotices();
  const review = useRoomReview(roomId, room);
  const joining = useRoomJoining(roomId, room);
  const finished = useRoomCompletion(roomId, room);
  const picks = useRoomPicks(roomId, room, notices);
  const actions = useRoomActions(roomId, room, notices, () => review.setEditingClosed(false));
  const { accountId, pageError, view } = room;
  const guide = useRoomGuide(view);
  const leaveRoom = useLeaveScreen("/app");
  const leave = accountId ? leaveRoom : undefined;

  // "Edit claims" is only meaningful for the current closing; a new status
  // must land back on the review screen in the same render it appears.
  const roomStatus = view?.room.status ?? null;
  const [lastRoomStatus, setLastRoomStatus] = useState(roomStatus);
  if (roomStatus !== lastRoomStatus) {
    setLastRoomStatus(roomStatus);
    review.setEditingClosed(false);
    notices.clear();
  }

  function createBill() {
    const destination = "/app/bill/new";
    router.push(accountId ? destination : `/auth?next=${encodeURIComponent(destination)}`);
  }

  if (!room.fragmentReady) return <RoomSkeleton onBack={leave} />;

  if (room.inviteToken && !view) {
    if (joining.refusal !== null) {
      return <RoomRefused refusal={joining.refusal} signedIn={accountId !== null} onBack={leave} />;
    }
    return (
      <RoomJoin
        bill={foundBill(roomId)}
        identity={joining.identity}
        onRetryIdentity={joining.retryIdentity}
        pending={joining.joinPending}
        errorMessage={pageError}
        onJoin={joining.join}
        onBack={leaveRoom}
      />
    );
  }

  if (!view) {
    if (room.loadFailure && !pageError) {
      return <RoomLoadError message={requestErrorMessage(room.loadFailure)} onRetry={room.retryLoad} onBack={leave} />;
    }
    if (!pageError) return <RoomSkeleton onBack={leave} />;
    return <RoomUnavailable message={pageError} signedIn={accountId !== null} onBack={leave} />;
  }

  const inRoom = (screen: ReactNode) => <GuestAnimals seats={view.room.participants}>{screen}</GuestAnimals>;

  if (view.room.status === "finalized") {
    return inRoom(
      <RoomFinished
        view={view}
        finished={finished}
        pageError={pageError}
        justRecorded={review.recordedHere}
        onBack={leave}
      />,
    );
  }

  const closedByHost = view.role === "host" && view.room.status === "closed";
  if (view.role === "host" && closedByHost && !review.editingClosed) {
    return inRoom(
      <RoomReviewing
        key={accountId}
        view={view}
        room={room}
        review={review}
        removingSomeone={actions.pendingParticipantIds.length > 0}
        onBack={leaveRoom}
      />,
    );
  }

  function stopEditingClosed() {
    review.setEditingClosed(false);
    notices.clear();
  }

  return inRoom(
    <RoomClaiming
      roomId={roomId}
      view={view}
      room={room}
      picks={picks}
      actions={actions}
      guide={guide}
      notice={notices.notice}
      onBack={review.editingClosed ? stopEditingClosed : leave}
      onReview={closedByHost ? stopEditingClosed : undefined}
      onCreateBill={createBill}
    />,
  );
}

export function RoomPageClient({ roomId }: RoomPageClientProps) {
  return <RoomPageContent key={roomId} roomId={roomId} />;
}

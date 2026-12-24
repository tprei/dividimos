"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RoomJoin } from "@/rooms/ui/join/room-join";
import { RoomSkeleton } from "@/rooms/ui/room-skeleton";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { RoomClaiming } from "./room-claiming";
import { RoomFinished } from "./room-finished";
import { RoomReviewing } from "./room-reviewing";
import { RoomUnavailable } from "./room-unavailable";
import { useRoomActions } from "./use-room-actions";
import { useRoomCompletion } from "./use-room-completion";
import { useRoomEntry } from "./use-room-entry";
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

  if (!room.fragmentReady) return <RoomSkeleton />;

  if (room.inviteToken && !view) {
    return (
      <main className="min-h-full bg-background pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-8">
        <RoomJoin
          identity={joining.identity}
          onRetryIdentity={joining.retryIdentity}
          pending={joining.joinPending}
          errorMessage={pageError}
          onJoin={joining.join}
          onBack={() => router.back()}
        />
      </main>
    );
  }

  if (!view) {
    if (room.loadFailure && !pageError) {
      return (
        <main className="flex min-h-full items-center justify-center">
          <SyncErrorState
            message={requestErrorMessage(room.loadFailure)}
            onRetry={room.retryLoad}
          />
        </main>
      );
    }
    if (!pageError) return <RoomSkeleton />;
    return <RoomUnavailable message={pageError} onCreateBill={createBill} onBack={() => router.back()} />;
  }

  if (view.room.status === "finalized") {
    return <RoomFinished view={view} finished={finished} pageError={pageError} justRecorded={review.recordedHere} />;
  }

  const closedByHost = view.role === "host" && view.room.status === "closed";
  if (view.role === "host" && closedByHost && !review.editingClosed) {
    return (
      <RoomReviewing
        key={accountId}
        view={view}
        room={room}
        review={review}
        removingSomeone={actions.pendingParticipantIds.length > 0}
        onBack={() => router.back()}
      />
    );
  }

  function stopEditingClosed() {
    review.setEditingClosed(false);
    notices.clear();
  }

  function leaveRoom() {
    if (window.history.length > 1) router.back();
    else router.push("/app");
  }

  const leave = accountId ? leaveRoom : undefined;

  return (
    <RoomClaiming
      roomId={roomId}
      view={view}
      room={room}
      picks={picks}
      actions={actions}
      notice={notices.notice}
      onBack={review.editingClosed ? stopEditingClosed : leave}
      onReview={closedByHost ? stopEditingClosed : undefined}
      onCreateBill={createBill}
    />
  );
}

export function RoomPageClient({ roomId }: RoomPageClientProps) {
  return <RoomPageContent key={roomId} roomId={roomId} />;
}

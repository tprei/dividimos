"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RoomLeftovers } from "@/rooms/ui/leftovers/room-leftovers";
import { RoomJoin } from "@/rooms/ui/join/room-join";
import { RoomSkeleton } from "@/rooms/ui/room-skeleton";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { RoomClaiming } from "./room-claiming";
import { RoomFinished } from "./room-finished";
import { RoomReviewing } from "./room-reviewing";
import { RoomUnavailable } from "./room-unavailable";
import { useRoomActions } from "./use-room-actions";
import { useRoomClaims } from "./use-room-claims";
import { useRoomCompletion } from "./use-room-completion";
import { useRoomEntry } from "./use-room-entry";
import { useRoomJoining } from "./use-room-joining";
import { useRoomLeftovers } from "./use-room-leftovers";
import { useRoomNotices } from "./use-room-notices";
import { useRoomReview } from "./use-room-review";

interface RoomPageClientProps {
  roomId: string;
}

function RoomPageContent({ roomId }: RoomPageClientProps) {
  const router = useRouter();
  const room = useRoomEntry(roomId);
  const notices = useRoomNotices(roomId);
  const review = useRoomReview(roomId, room);
  const leftovers = useRoomLeftovers(roomId, room, notices);
  const joining = useRoomJoining(roomId, room);
  const finished = useRoomCompletion(roomId, room);
  const claims = useRoomClaims(roomId, room, notices);
  const actions = useRoomActions(roomId, room, notices, () => review.setEditingClosed(false));
  const { accountId, connected, pageError, view } = room;

  // "Edit claims" is only meaningful for the current closing; a new status
  // must land back on the review screen in the same render it appears.
  const roomStatus = view?.room.status ?? null;
  const [lastRoomStatus, setLastRoomStatus] = useState(roomStatus);
  if (roomStatus !== lastRoomStatus) {
    setLastRoomStatus(roomStatus);
    review.setEditingClosed(false);
    leftovers.setOpen(false);
    notices.clear();
  }

  function createBill() {
    const destination = "/app/bill/new";
    router.push(accountId ? destination : `/auth?next=${encodeURIComponent(destination)}`);
  }

  if (!room.fragmentReady) return <RoomSkeleton />;

  if (room.inviteToken && !view) {
    return (
      <main className="min-h-full bg-background px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-8">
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
        view={view}
        room={room}
        review={review}
        removingSomeone={actions.pendingParticipantIds.length > 0}
      />
    );
  }

  if (view.role === "host" && leftovers.open && view.room.status === "open") {
    return (
      <>
        {pageError && <p role="alert" className="mx-auto mt-3 max-w-2xl rounded-xl border px-4 py-3 text-sm text-destructive-text">{pageError}</p>}
        <RoomLeftovers
          room={view.room}
          connected={connected}
          pending={leftovers.pending}
          error={leftovers.error}
          notice={notices.notice}
          onBack={() => leftovers.show(false)}
          onSplit={leftovers.split}
        />
      </>
    );
  }

  function stopEditingClosed() {
    review.setEditingClosed(false);
    notices.clear();
  }

  return (
    <RoomClaiming
      roomId={roomId}
      view={view}
      room={room}
      claims={claims}
      actions={actions}
      notice={notices.notice}
      onBack={review.editingClosed ? stopEditingClosed : () => router.back()}
      onReview={closedByHost ? stopEditingClosed : undefined}
      onReviewLeftovers={() => leftovers.show(true)}
      onCreateBill={createBill}
    />
  );
}

export function RoomPageClient({ roomId }: RoomPageClientProps) {
  return <RoomPageContent key={roomId} roomId={roomId} />;
}

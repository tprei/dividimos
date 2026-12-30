import type { RoomView } from "@/rooms/domain/room";
import { roomGuestsOf } from "@/rooms/domain/room-guests";
import { RoomReview } from "@/rooms/ui/review/room-review";
import { useRoomDestination } from "./use-room-destination";
import type { RoomEntry } from "./use-room-entry";
import type { RoomReviewState } from "./use-room-review";

type RoomReviewingProps = {
  view: Extract<RoomView, { role: "host" }>;
  room: RoomEntry;
  review: RoomReviewState;
  removingSomeone: boolean;
  onBack: () => void;
};

export function RoomReviewing({ view, room, review, removingSomeone, onBack }: RoomReviewingProps) {
  const { connected, entry } = room;
  const errorMessage = room.pageError ?? review.routesError;
  const destination = useRoomDestination(view, review.routes);
  const place = destination.status === "read" ? destination.place : null;
  const groupGuests = place?.kind === "group" ? place.snapshot.guests : [];
  const guests = roomGuestsOf(
    { participants: view.room.participants, routes: review.routes ?? [], groupGuests },
    review.guestPicks,
  );
  const saving = removingSomeone || Object.keys(entry?.edits ?? {}).length > 0;
  let blockerMessage: string | null = null;
  if (!connected) blockerMessage = "Reconectando. Aguarde os dados atuais da sala.";
  else if (saving) blockerMessage = "Salvando uma alteração. Aguarde antes de registrar a conta.";

  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      {errorMessage && <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{errorMessage}</p>}
      <RoomReview
        view={view}
        routes={review.routes}
        routesFailed={review.routesError !== null}
        pending={review.finalizePending}
        blockerMessage={blockerMessage}
        payers={review.payers}
        payerActions={review.payerActions}
        destination={destination}
        guestMatches={guests.length > 0 && groupGuests.length > 0 ? { guests, groupGuests, onPick: review.pickGuest } : null}
        onBack={onBack}
        onEditClaims={() => review.setEditingClosed(true)}
        onFinalize={() => void review.finalize(guests)}
      />
    </main>
  );
}

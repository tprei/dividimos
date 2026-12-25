import type { RoomView } from "@/rooms/domain/room";
import { RoomDestinationSection } from "@/rooms/ui/review/room-destination-section";
import { RoomReview } from "@/rooms/ui/review/room-review";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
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
  const { connected, entry, pageError } = room;
  const destination = useRoomDestination(view, review.routes);
  const saving = removingSomeone || Object.keys(entry?.edits ?? {}).length > 0;
  let blockerMessage: string | null = null;
  if (!connected) blockerMessage = "Reconectando. Aguarde os dados atuais da sala.";
  else if (saving) blockerMessage = "Salvando uma alteração. Aguarde antes de registrar a conta.";

  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      {pageError && <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{pageError}</p>}
      <RoomReview
        view={view}
        routes={review.routes}
        pending={review.finalizePending}
        blockerMessage={blockerMessage}
        payers={review.payers}
        payerActions={review.payerActions}
        destination={
          destination.status === "failed" ? (
            <SyncErrorState
              title="Não deu pra ler o grupo desta conta"
              message={destination.message}
              retrying={destination.retrying}
              onRetry={destination.retry}
            />
          ) : (
            <RoomDestinationSection {...destination.shown} />
          )
        }
        onBack={onBack}
        onEditClaims={() => review.setEditingClosed(true)}
        onFinalize={review.finalize}
      />
    </main>
  );
}

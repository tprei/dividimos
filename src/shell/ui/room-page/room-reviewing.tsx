import type { RoomView } from "@/rooms/domain/room";
import { RoomReview } from "@/rooms/ui/review/room-review";
import type { RoomEntry } from "./use-room-entry";
import type { RoomReviewState } from "./use-room-review";

type RoomReviewingProps = {
  view: Extract<RoomView, { role: "host" }>;
  room: RoomEntry;
  review: RoomReviewState;
  removingSomeone: boolean;
};

export function RoomReviewing({ view, room, review, removingSomeone }: RoomReviewingProps) {
  const { connected, entry, pageError } = room;
  const saving = removingSomeone || (entry?.pendingItemIds.length ?? 0) > 0;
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
        onSetPayerFull={review.setPayerFull}
        onSplitPaymentEqually={review.splitEqually}
        onSetPayerAmount={review.setPayerAmount}
        onRemovePayerEntry={review.removePayer}
        onEditClaims={() => review.setEditingClosed(true)}
        onFinalize={review.finalize}
      />
    </main>
  );
}

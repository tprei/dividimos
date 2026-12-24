import type { RoomCompletion, RoomView } from "@/rooms/domain/room";
import { isRoomHost } from "@/rooms/domain/room-policy";
import { RoomBreakdown } from "@/rooms/ui/finished/room-breakdown";
import { RoomSkeleton } from "@/rooms/ui/room-skeleton";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import type { RoomCompletionState } from "./use-room-completion";

const ACTION_LABELS: Record<RoomCompletion["action"]["kind"], string | undefined> = {
  view_expense: "Ver conta",
  accept_invitation: "Aceitar convite e ver conta",
  claim_guest: "Vincular minha parte e ver conta",
  sign_in: "Entrar para vincular minha parte",
  unavailable: undefined,
};

function headingFor(view: RoomView): string {
  if (view.role === "host") return "Conta registrada";
  const hostFirstName = view.room.participants.find(isRoomHost)?.displayName.trim().split(/\s+/)[0];
  return hostFirstName ? `${hostFirstName} encerrou a sala` : "Sala encerrada";
}

function ErrorMessage({ children }: { children: string }) {
  return <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">{children}</p>;
}

type RoomFinishedProps = {
  view: RoomView;
  finished: RoomCompletionState;
  pageError: string | null;
  justRecorded: boolean;
};

export function RoomFinished({ view, finished, pageError, justRecorded }: RoomFinishedProps) {
  const { completion, error, pending, actionPending } = finished;
  if (completion === null) {
    if (error === null) return <RoomSkeleton />;
    return (
      <main className="flex min-h-full items-center justify-center">
        <SyncErrorState message={pageError ?? error} onRetry={finished.retry} retrying={pending} />
      </main>
    );
  }
  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      {pageError && <ErrorMessage>{pageError}</ErrorMessage>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {pending && <p role="status" className="text-sm text-muted-foreground">Atualizando sua parte...</p>}
      <RoomBreakdown
        bill={completion.bill}
        selfParticipantIndex={completion.selfParticipantIndex}
        heading={headingFor(view)}
        actionLabel={ACTION_LABELS[completion.action.kind]}
        actionDisabled={pending}
        actionPending={actionPending}
        onAction={completion.action.kind === "unavailable" ? undefined : finished.runAction}
        justRecorded={justRecorded}
      />
    </main>
  );
}

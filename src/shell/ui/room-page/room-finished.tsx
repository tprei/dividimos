import dynamic from "next/dynamic";
import type { RoomCompletion, RoomView } from "@/rooms/domain/room";
import { isRoomHost } from "@/rooms/domain/room-policy";
import { RoomBreakdown } from "@/rooms/ui/finished/room-breakdown";
import { RoomSkeleton } from "@/rooms/ui/room-skeleton";
import { Skeleton } from "@/shared/ui/skeleton";
import { RoomLoadError } from "./room-unavailable";
import type { RoomCompletionState } from "./use-room-completion";

const RoomPayment = dynamic(() => import("./room-payment").then((module) => ({ default: module.RoomPayment })), {
  ssr: false,
  loading: () => <Skeleton className="h-12 w-full rounded-panel" />,
});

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
  return (
    <p role="alert" className="rounded-xl border p-3 text-sm text-destructive-text">
      {children}
    </p>
  );
}

function settlesWithSomeone({ bill, selfParticipantIndex }: RoomCompletion): boolean {
  if (selfParticipantIndex === null || bill.status === "deleted") return false;
  const nets = bill.shares.map((share) => -share);
  for (const { participantIndex, amountCents } of bill.payers) nets[participantIndex] += amountCents;
  const mine = nets[selfParticipantIndex];
  return bill.participants.some(({ participantIndex, isGuest }) => !isGuest && nets[participantIndex] * mine < 0);
}

/** How many bills a claim would take, when the one on screen is not all of them. */
function claimNoteOf({ guestBills, selfParticipantIndex }: RoomCompletion): string | undefined {
  if (guestBills === null) return undefined;
  if (guestBills.count > 1) return `Sua parte está em ${guestBills.count} contas do grupo.`;
  return selfParticipantIndex === null ? "Sua parte está em outra conta do grupo." : undefined;
}

type RoomFinishedProps = {
  view: RoomView;
  finished: RoomCompletionState;
  pageError: string | null;
  justRecorded: boolean;
  onBack: (() => void) | undefined;
};

export function RoomFinished({ view, finished, pageError, justRecorded, onBack }: RoomFinishedProps) {
  const { completion, error, pending, actionPending } = finished;
  if (completion === null) {
    if (error === null) return <RoomSkeleton onBack={onBack} />;
    return <RoomLoadError message={pageError ?? error} onRetry={finished.retry} retrying={pending} onBack={onBack} />;
  }
  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      {pageError && <ErrorMessage>{pageError}</ErrorMessage>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {pending && (
        <p role="status" className="text-sm text-muted-foreground">
          Atualizando sua parte...
        </p>
      )}
      <RoomBreakdown
        bill={completion.bill}
        seats={completion.seats}
        selfParticipantIndex={completion.selfParticipantIndex}
        heading={headingFor(view)}
        actionLabel={ACTION_LABELS[completion.action.kind]}
        actionNote={claimNoteOf(completion)}
        actionDisabled={pending}
        actionPending={actionPending}
        onAction={completion.action.kind === "unavailable" ? undefined : finished.runAction}
        justRecorded={justRecorded}
        onBack={onBack}
        payment={
          completion.action.kind === "view_expense" && settlesWithSomeone(completion) ? (
            <RoomPayment
              expenseId={completion.action.expenseId}
              groupId={completion.action.groupId}
              versionNo={completion.bill.versionNo}
            />
          ) : undefined
        }
      />
    </main>
  );
}

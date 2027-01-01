"use client";

import { useId, useMemo, useState } from "react";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { payerChoices } from "@/expenses/ui/division/payer-split";
import { usePayerSplit, type PayerStoreActions } from "@/expenses/ui/division/use-payer-split";
import { displayNames } from "@/people/domain/display-name";
import { GuestAnimals } from "@/people/ui/guest-avatar";
import { RoomFinalBoard } from "@/rooms/ui/finished/room-final-board";
import { JoinersUnread } from "@/rooms/ui/review/joiners-unread";
import { RoomGuestMatches, type RoomGuestMatchesProps } from "@/rooms/ui/review/room-guest-matches";
import { recordedNameOf, type RoomGuest } from "@/rooms/domain/room-guests";
import { RoomPayerSection } from "@/rooms/ui/review/room-payer-section";
import { Money } from "@/shared/ui/money";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Skeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { previewRoomDivision } from "@/rooms/domain/room-bill";
import { billInPlace, joiningText, joiningTextWithNames, type RoomPlace } from "@/rooms/domain/room-destination";
import { buildAssignmentDivision } from "@/rooms/domain/room-division";
import {
  activeParticipants,
  buildRoomFailureMessage,
  eligiblePayers,
  type EligiblePayer,
  type RoomPayerDraft,
} from "@/rooms/domain/room-payers";
import type {
  RoomFinalizationParticipant,
  AssignmentBillBreakdown,
  RoomParticipant,
  RoomView,
} from "@/rooms/domain/room";
import type { ExpensePayload } from "@/ledger/domain/expense-record";

export type RoomDestination =
  | { status: "reading" }
  | { status: "read"; place: RoomPlace; joiningIds: readonly string[] }
  | { status: "failed"; retrying: boolean; retry: () => void };

interface RoomReviewProps {
  view: Extract<RoomView, { role: "host" }>;
  routes: readonly RoomFinalizationParticipant[] | null;
  routesFailed: boolean;
  pending: boolean;
  blockerMessage?: string | null;
  payers: RoomPayerDraft[];
  payerActions: PayerStoreActions;
  destination: RoomDestination;
  /** Who came in without an account. The host is only asked about them when the group has guests they could be. */
  guests: readonly RoomGuest[];
  onPickGuest: RoomGuestMatchesProps["onPick"];
  onBack: () => void;
  onEditClaims: () => void;
  onFinalize: () => void;
}

/** How the bill is recorded: whoever the host tied to a guest already has the name and the face of that guest. */
function nameInBill(guests: readonly RoomGuest[], { id, displayName }: RoomParticipant): string {
  const guest = guests.find(({ participantId }) => participantId === id);
  return guest === undefined ? displayName : recordedNameOf(guest);
}

function faceIdInBill(guests: readonly RoomGuest[], id: string): string {
  const place = guests.find(({ participantId }) => participantId === id)?.place;
  return place?.kind === "known" ? place.guest.id : id;
}

function seatsInBill(guests: readonly RoomGuest[], roomParticipantIds: readonly string[]) {
  return roomParticipantIds.map((id, index) => ({ roomParticipantId: faceIdInBill(guests, id), index }));
}

/** Who can have paid, by their account, and then the guests of the room. */
function seatedPeople(
  eligible: readonly EligiblePayer[],
  present: readonly RoomParticipant[],
  hostUserId: string | undefined,
  joiningIds: readonly string[],
  guests: readonly RoomGuest[],
): SplitPerson[] {
  const nameOf = (participant: RoomParticipant) => nameInBill(guests, participant);
  const seated = [
    ...eligible.map(({ participant, userId }) => ({ participant, id: userId })),
    ...present
      .filter(({ isGuest }) => isGuest)
      .map((participant) => ({ participant, id: faceIdInBill(guests, participant.id) })),
  ];
  const labels = displayNames(
    seated.map(({ participant, id }) => ({ id, name: nameOf(participant) })),
    { style: "short", viewerId: hostUserId },
  );
  return seated.map(({ participant, id }) => ({
    id,
    label: labels.get(id) ?? nameOf(participant),
    name: nameOf(participant),
    avatarUrl: participant.avatarUrl,
    isGuest: participant.isGuest,
    joining: joiningIds.includes(participant.id),
  }));
}

// Routed kinds decide participant order and isGuest, matching what finalize signs.
function canonicalPreviewBill(
  view: Extract<RoomView, { role: "host" }>,
  preview: { payload: ExpensePayload; roomParticipantIds: string[] },
  payers: readonly RoomPayerDraft[],
  guests: readonly RoomGuest[],
): AssignmentBillBreakdown {
  const { payload, roomParticipantIds } = preview;
  const roomParticipants = new Map(view.room.participants.map((participant) => [participant.id, participant]));
  return {
    status: "active",
    versionNo: 0,
    title: view.room.title,
    occurredOn: view.room.occurredOn,
    items: payload.items,
    itemAssignments: payload.itemAssignments,
    participants: payload.participants.map((ref, participantIndex) => {
      const participant = roomParticipants.get(roomParticipantIds[participantIndex]);
      if (!participant) throw new Error("preview participant missing from the room");
      return {
        participantIndex,
        displayName: nameInBill(guests, participant),
        avatarUrl: participant.avatarUrl,
        isGuest: ref.kind === "guest",
        erased: participant.erased,
      };
    }),
    shares: payload.shares,
    payers: payers.flatMap(({ userId, amountCents }) => {
      const participantIndex = payload.participants.findIndex((ref) => ref.kind === "user" && ref.userId === userId);
      return participantIndex === -1 ? [] : [{ participantIndex, amountCents }];
    }),
    totalCents: view.room.totalCents,
    serviceFeeBasisPoints: view.room.serviceFeeBasisPoints,
    fixedFeeCents: view.room.fixedFeeCents,
    discountCents: view.room.discountCents,
  };
}

function subtitleOf(billTitle: string, destination: RoomDestination): string {
  if (destination.status === "reading") return `${billTitle} em…`;
  return destination.status === "read" ? billInPlace(billTitle, destination.place) : billTitle;
}

function totalNoteOf({ serviceFeeBasisPoints, discountCents }: RoomReviewProps["view"]["room"]): string | null {
  const parts = [...(serviceFeeBasisPoints > 0 ? ["serviço"] : []), ...(discountCents > 0 ? ["desconto"] : [])];
  return parts.length > 0 ? `com ${parts.join(" e ")}` : null;
}

/** The faces are already the ones the bill is recorded with. */
export function RoomReview(props: RoomReviewProps) {
  const { view, destination } = props;
  const place = destination.status === "read" ? destination.place : null;
  return (
    <GuestAnimals
      seats={view.room.participants}
      groupGuests={place?.kind === "group" ? place.snapshot.guests : undefined}
    >
      <ReviewScreen {...props} />
    </GuestAnimals>
  );
}

function ReviewScreen({
  view,
  routes,
  routesFailed,
  pending,
  blockerMessage,
  payers,
  payerActions,
  destination,
  guests,
  onPickGuest,
  onBack,
  onEditClaims,
  onFinalize,
}: RoomReviewProps) {
  const [attempted, setAttempted] = useState(false);
  const joiningTextId = useId();
  const unreadTextId = useId();
  const loading = destination.status === "reading" || (routes === null && !routesFailed);
  const present = activeParticipants(view.room);
  const joiningIds = destination.status === "read" ? destination.joiningIds : [];
  const joiningNames = present.filter(({ id }) => joiningIds.includes(id)).map(({ displayName }) => displayName);
  const eligible = useMemo(() => eligiblePayers(view), [view]);
  const payerIds = useMemo(() => eligible.map(({ userId }) => userId), [eligible]);
  const hostUserId = eligible.find(({ participant }) => participant.id === view.room.selfParticipantId)?.userId;
  const payerSplit = usePayerSplit({
    participantIds: payerIds,
    totalCents: view.room.totalCents,
    initialPayers: () => payers,
    fallbackId: hostUserId ?? "",
    actions: payerActions,
  });
  const divisionResult = buildAssignmentDivision(view);
  const preview = routes !== null && divisionResult.ok ? previewRoomDivision(view, routes) : null;
  const previewBill = preview ? canonicalPreviewBill(view, preview, payers, guests) : null;
  const paidCents = payers.reduce((sum, payer) => sum + payer.amountCents, 0);
  const asked = guests.find(({ place }) => place.kind === "asked");
  const showsGuests = asked !== undefined || guests.some(({ choices }) => choices.length > 0);

  let blocker = blockerMessage ?? null;
  if (!blocker && view.room.status !== "closed") {
    blocker = "Feche as escolhas antes de registrar a conta.";
  } else if (!blocker && eligible.length === 0) {
    blocker = "Nenhuma pessoa com conta no Dividimos pode ser pagadora.";
  } else if (!blocker && !divisionResult.ok) {
    blocker = buildRoomFailureMessage(divisionResult.issue.code);
  } else if (!blocker && routesFailed) {
    blocker = "Não deu pra carregar a divisão final. Volte e abra a sala de novo.";
  } else if (!blocker && destination.status === "failed") {
    blocker = "Falta ver quem entra no grupo. Tente de novo antes de registrar a conta.";
  } else if (!blocker && asked) {
    blocker = `Falta dizer quem é ${asked.displayName}.`;
  } else if (!blocker && (payerSplit.draft.included.length === 0 || payers.length === 0)) {
    blocker = "Falta dizer quem pagou a conta.";
  } else if (!blocker && paidCents !== view.room.totalCents) {
    blocker = "Os valores pagos precisam somar exatamente o total da conta.";
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <ScreenHeader
        back
        onBack={onBack}
        title="Revisão"
        subtitle={subtitleOf(view.room.title, destination)}
        wrapsSubtitle
      />
      <div className="flex-1 space-y-6 px-4 py-3">
        <RoomPayerSection
          payers={payerChoices(seatedPeople(eligible, present, hostUserId, joiningIds, guests))}
          split={payerSplit}
          totalCents={view.room.totalCents}
          totalNote={totalNoteOf(view.room)}
        />
        {showsGuests && !loading && <RoomGuestMatches guests={guests} onPick={onPickGuest} />}
        {(loading || previewBill) && (
          <section className="space-y-3" aria-labelledby="room-review-board-heading">
            <h2 id="room-review-board-heading" className="text-base font-medium">
              Quadro final
            </h2>
            {previewBill && !loading ? (
              <RoomFinalBoard
                bill={previewBill}
                seats={seatsInBill(guests, preview?.roomParticipantIds ?? [])}
                selfParticipantIndex={preview?.roomParticipantIds.indexOf(view.room.selfParticipantId) ?? null}
                joining={
                  destination.status === "read" && preview && joiningIds.length > 0
                    ? {
                        place: destination.place,
                        participantIndexes: new Set(joiningIds.map((id) => preview.roomParticipantIds.indexOf(id))),
                        text: joiningText(joiningNames),
                      }
                    : null
                }
              />
            ) : (
              <Skeleton className="h-40 w-full rounded-2xl" />
            )}
          </section>
        )}

        {blocker && attempted && (
          <p role="alert" className="text-sm text-destructive-text">
            {blocker}
          </p>
        )}
      </div>
      <footer className="sticky bottom-0 z-10 grid gap-2 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:grid-cols-[auto_1fr]">
        <p id={joiningTextId} role="status" className="sr-only">
          {destination.status === "reading" && "Carregando o grupo"}
          {joiningNames.length > 0 && joiningTextWithNames(joiningNames)}
        </p>
        {destination.status === "failed" && (
          <JoinersUnread
            textId={unreadTextId}
            retrying={destination.retrying}
            onRetry={destination.retry}
            className="col-span-full"
          />
        )}
        <Button type="button" variant="outline" className="h-12" disabled={pending} onClick={onEditClaims}>
          Corrigir escolhas
        </Button>
        <Button
          type="button"
          className="h-12 font-semibold"
          aria-describedby={destination.status === "failed" ? unreadTextId : joiningTextId}
          pending={pending || loading}
          pendingLabel={pending ? "Registrando…" : "Carregando…"}
          onClick={() => {
            setAttempted(true);
            if (!blocker && previewBill) onFinalize();
          }}
        >
          Registrar conta de <Money cents={view.room.totalCents} />
        </Button>
      </footer>
    </div>
  );
}

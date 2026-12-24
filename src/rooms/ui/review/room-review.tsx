"use client";

import { useMemo, useState } from "react";
import { PayerSplit } from "@/expenses/ui/division/payer-split";
import { usePayerSplit, type PayerStoreActions } from "@/expenses/ui/division/use-payer-split";
import { payerSplitProps } from "@/expenses/ui/wizard/payer-split-props";
import { displayNames } from "@/people/domain/display-name";
import { RoomFinalBoard } from "@/rooms/ui/finished/room-final-board";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { Money } from "@/shared/ui/money";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Skeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { previewRoomDivision } from "@/rooms/domain/room-bill";
import { buildAssignmentDivision } from "@/rooms/domain/room-division";
import {
  activeParticipants,
  buildRoomFailureMessage,
  eligiblePayers,
  type RoomPayerDraft,
} from "@/rooms/domain/room-payers";
import type { RoomFinalizationParticipant, AssignmentBillBreakdown, RoomView } from "@/rooms/domain/room";
import type { ExpensePayload } from "@/ledger/domain/expense-record";

interface RoomReviewProps {
  view: Extract<RoomView, { role: "host" }>;
  routes: readonly RoomFinalizationParticipant[] | null;
  pending: boolean;
  blockerMessage?: string | null;
  payers: RoomPayerDraft[];
  payerActions: PayerStoreActions;
  onEditClaims: () => void;
  onFinalize: () => void;
}

// Routed kinds decide participant order and isGuest, matching what finalize signs.
function canonicalPreviewBill(
  view: Extract<RoomView, { role: "host" }>,
  preview: { payload: ExpensePayload; roomParticipantIds: string[] },
  payers: readonly RoomPayerDraft[],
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
        displayName: participant.displayName,
        avatarUrl: participant.avatarUrl,
        isGuest: ref.kind === "guest",
        erased: participant.erased,
      };
    }),
    shares: payload.shares,
    payers: payers.flatMap(({ userId, amountCents }) => {
      const participantIndex = payload.participants.findIndex(
        (ref) => ref.kind === "user" && ref.userId === userId,
      );
      return participantIndex === -1 ? [] : [{ participantIndex, amountCents }];
    }),
    totalCents: view.room.totalCents,
    serviceFeeBasisPoints: view.room.serviceFeeBasisPoints,
    fixedFeeCents: view.room.fixedFeeCents,
  };
}

export function RoomReview({
  view,
  routes,
  pending,
  blockerMessage,
  payers,
  payerActions,
  onEditClaims,
  onFinalize,
}: RoomReviewProps) {
  const [attempted, setAttempted] = useState(false);
  const eligible = useMemo(() => eligiblePayers(view), [view]);
  const payerIds = useMemo(() => eligible.map(({ userId }) => userId), [eligible]);
  const hostUserId = eligible.find(({ participant }) => participant.id === view.room.selfParticipantId)?.userId;
  const labels = displayNames(
    eligible.map(({ participant, userId }) => ({ id: userId, name: participant.displayName })),
    { style: "short", viewerId: hostUserId },
  );
  const people = eligible.map(({ participant, userId }) => ({
    id: userId,
    label: labels.get(userId) ?? participant.displayName,
    name: participant.displayName,
    avatarUrl: participant.avatarUrl,
    isGuest: false,
  }));
  const payerSplit = usePayerSplit({
    participantIds: payerIds,
    totalCents: view.room.totalCents,
    initialPayers: () => payers,
    fallbackId: hostUserId ?? "",
    actions: payerActions,
  });
  useBackHandler(!pending, onEditClaims);
  const divisionResult = buildAssignmentDivision(view);
  const preview = routes !== null && divisionResult.ok ? previewRoomDivision(view, routes) : null;
  const previewBill = preview ? canonicalPreviewBill(view, preview, payers) : null;
  const paidCents = payers.reduce((sum, payer) => sum + payer.amountCents, 0);

  let blocker = blockerMessage ?? null;
  if (!blocker && view.room.status !== "closed") {
    blocker = "Feche as escolhas antes de registrar a conta.";
  } else if (!blocker && eligible.length === 0) {
    blocker = "Nenhuma pessoa com conta no Dividimos pode ser pagadora.";
  } else if (!blocker && !divisionResult.ok) {
    blocker = buildRoomFailureMessage(divisionResult.issue.code);
  } else if (!blocker && routes === null) {
    blocker = "Carregando a divisão final. Aguarde antes de registrar a conta.";
  } else if (!blocker && (payerSplit.draft.included.length === 0 || payers.length === 0)) {
    blocker = "Falta dizer quem pagou a conta.";
  } else if (!blocker && paidCents !== view.room.totalCents) {
    blocker = "Os valores pagos precisam somar exatamente o total da conta.";
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <ScreenHeader back onBack={onEditClaims} title="Revisão" subtitle={view.room.title} />
      <div className="flex-1 space-y-6 px-4 py-3">

      <PayerSplit
        {...payerSplitProps(payerSplit, people)}
        totalCents={view.room.totalCents}
        totalNote={view.room.serviceFeeBasisPoints > 0 ? "com serviço" : null}
        hasGuests={activeParticipants(view.room).some((participant) => participant.isGuest)}
      />
      {(routes === null || previewBill) && (
        <section className="space-y-3" aria-labelledby="room-review-board-heading">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="room-review-board-heading" className="text-base font-medium">Quadro final</h2>
            <Money cents={view.room.totalCents} className="text-base font-semibold" />
          </div>
          {previewBill ? (
            <RoomFinalBoard
              bill={previewBill}
              selfParticipantIndex={preview?.roomParticipantIds.indexOf(view.room.selfParticipantId) ?? null}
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
        <Button type="button" variant="outline" className="h-12" disabled={pending} onClick={onEditClaims}>
          Corrigir escolhas
        </Button>
        <Button
          type="button"
          className="h-12 font-semibold"
          pending={pending}
          pendingLabel="Registrando…"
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

"use client";

import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { RoomFinalBoard } from "@/rooms/ui/finished/room-final-board";
import { AmountHeroCard, type AmountHeroDetail } from "@/shared/ui/amount-hero-card";
import { Miniature } from "@/shared/ui/miniature";
import { Money } from "@/shared/ui/money";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";
import type { AssignmentBillBreakdown, RoomBillIndex } from "@/rooms/domain/room";

interface RoomBreakdownProps {
  bill: AssignmentBillBreakdown;
  seats?: readonly RoomBillIndex[];
  selfParticipantIndex?: number | null;
  heading?: string;
  actionLabel?: string;
  actionNote?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  actionPending?: boolean;
  justRecorded?: boolean;
  onBack?: () => void;
  payment?: ReactNode;
}

function serviceFeePercentText(basisPoints: number): string {
  return (basisPoints / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export function RoomBreakdown({
  bill,
  seats = [],
  selfParticipantIndex,
  heading = "Conta registrada",
  actionLabel,
  actionNote,
  onAction,
  actionDisabled = false,
  actionPending = false,
  justRecorded = false,
  onBack,
  payment,
}: RoomBreakdownProps) {
  if (bill.status === "deleted") {
    return (
      <>
        <ScreenHeader back={onBack !== undefined} onBack={onBack} title="Conta" />
        <section className="mx-4 rounded-2xl border bg-card p-5">
          <h2 className="font-heading text-lg font-semibold">Conta excluída</h2>
        </section>
      </>
    );
  }

  const selfIndex =
    selfParticipantIndex != null &&
    bill.participants.some((participant) => participant.participantIndex === selfParticipantIndex) &&
    bill.shares[selfParticipantIndex] !== undefined
      ? selfParticipantIndex
      : null;
  const selfItemCount =
    bill.itemAssignments?.filter((assignment) => assignment.participantIndex === selfIndex).length ?? 0;
  const billDetails: AmountHeroDetail[] = [];
  if (bill.serviceFeeBasisPoints > 0) {
    billDetails.push({ label: "Serviço", value: `${serviceFeePercentText(bill.serviceFeeBasisPoints)}%` });
  }
  if (bill.discountCents > 0) {
    billDetails.push({ label: "Desconto", value: <Money cents={-bill.discountCents} size="sm" /> });
  }
  const payerIndexes = bill.payers.map((payer) => payer.participantIndex);
  if (payerIndexes.length > 1) billDetails.push({ label: "Quem pagou", value: `${payerIndexes.length} pessoas` });
  else if (payerIndexes.length === 1) {
    const payer = bill.participants.find((person) => person.participantIndex === payerIndexes[0]);
    billDetails.push({
      label: "Quem pagou",
      value: payerIndexes[0] === selfIndex ? "Você" : payer ? payer.displayName : "—",
    });
  }

  return (
    <section className="flex min-h-full flex-1 flex-col" aria-label={heading}>
      <ScreenHeader
        back={onBack !== undefined}
        onBack={onBack}
        title={heading}
        subtitle={bill.title}
        leading={
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-success/15 text-success-text">
            <Check aria-hidden className="size-5" />
          </span>
        }
      />
      <div className="flex-1 space-y-6 px-4 py-3">
        {justRecorded && (
          <Miniature kind="notinha" sound="nota" className="mx-auto [--size:9rem] compact:[--size:6rem]" />
        )}

        {selfIndex === null ? (
          <AmountHeroCard
            role="region"
            aria-label="Total da conta"
            label="Total da conta"
            cents={bill.totalCents}
            details={billDetails}
          />
        ) : (
          <AmountHeroCard
            role="region"
            aria-label="Sua parte"
            label="Sua parte"
            cents={bill.shares[selfIndex]}
            details={[
              { label: "Total da conta", value: <Money cents={bill.totalCents} size="sm" /> },
              { label: "Itens", value: selfItemCount },
              ...billDetails,
            ]}
            footer={payment}
          />
        )}

        <section className="space-y-3" aria-labelledby="room-final-board-heading">
          <h2 id="room-final-board-heading" className="text-base font-medium">
            Quadro final
          </h2>
          <RoomFinalBoard bill={bill} seats={seats} selfParticipantIndex={selfIndex} />
        </section>
      </div>

      {onAction && (
        <footer className="sticky bottom-0 z-10 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          {actionNote && <p className="mb-2 text-center text-sm text-muted-foreground">{actionNote}</p>}
          <Button
            type="button"
            variant={payment ? "outline" : "default"}
            className="h-12 w-full whitespace-normal text-sm font-semibold"
            disabled={actionDisabled}
            pending={actionPending}
            onClick={onAction}
          >
            {actionLabel}
          </Button>
        </footer>
      )}
    </section>
  );
}

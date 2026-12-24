"use client";

import type { Transfer } from "@/ledger/domain/balances";
import { canReceiveFromGuest, type SettlementPerson } from "@/settlements/domain/settlement-people";
import { TransferRow } from "@/settlements/ui/balances/transfer-row";
import type { SelectedTransfer } from "@/settlements/ui/balances/transfer-plan";
import { formatBRL } from "@/shared/kernel/cents";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

type SuggestedTransfersProps = {
  transfers: Transfer[];
  peopleById: ReadonlyMap<string, SettlementPerson>;
  labels: ReadonlyMap<string, string>;
  meId: string;
  selected: SelectedTransfer;
  canReceive: boolean;
  onReceiveGuest: (guest: SettlementPerson) => void;
  onOpenTransfer: (transfer: Transfer) => void;
};

export function SuggestedTransfers({
  transfers,
  peopleById,
  labels,
  meId,
  selected,
  canReceive,
  onReceiveGuest,
  onOpenTransfer,
}: SuggestedTransfersProps) {
  const nameOf = (id: string) => peopleById.get(id)?.name ?? id;
  const highlightedTransfer = transfers.find(
    ({ fromId, toId }) => fromId === selected?.from && toId === selected.to,
  );
  const announcement = highlightedTransfer
    ? `Transferência selecionada: ${nameOf(highlightedTransfer.fromId)} paga ${formatBRL(highlightedTransfer.amountCents)} para ${nameOf(highlightedTransfer.toId)}`
    : "";

  return (
    <section
      aria-label="Quem paga quem"
      className="min-w-0"
    >
      <SectionHeading title="Quem paga quem" />
      <SectionCard className="divide-y divide-border">
        {transfers.map((transfer) => {
          const from = peopleById.get(transfer.fromId);
          const to = peopleById.get(transfer.toId);
          if (!from || !to) return null;
          const highlighted =
            selected !== null &&
            selected.from === transfer.fromId &&
            selected.to === transfer.toId;
          return (
            <TransferRow
              key={`${transfer.fromId}-${transfer.toId}`}
              transfer={transfer}
              from={from}
              to={to}
              fromLabel={labels.get(from.id) ?? from.name}
              toLabel={labels.get(to.id) ?? to.name}
              meId={meId}
              highlighted={highlighted}
              canReceiveGuest={canReceive && canReceiveFromGuest(transfer, peopleById, meId)}
              onReceiveGuest={() => onReceiveGuest(from)}
              onPay={() => onOpenTransfer(transfer)}
              onCollect={() => onOpenTransfer(transfer)}
            />
          );
        })}
      </SectionCard>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}

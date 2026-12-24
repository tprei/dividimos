"use client";

import type { Transfer } from "@/ledger/domain/balances";
import { canReceiveFromGuest, type SettlementPerson } from "@/settlements/domain/settlement-people";
import { TransferRow } from "@/settlements/ui/balances/transfer-row";
import type { SelectedTransfer } from "@/settlements/ui/balances/transfer-plan";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

type SuggestedTransfersProps = {
  title: string;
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
  title,
  transfers,
  peopleById,
  labels,
  meId,
  selected,
  canReceive,
  onReceiveGuest,
  onOpenTransfer,
}: SuggestedTransfersProps) {
  return (
    <section aria-label={title}>
      <SectionHeading title={title} />
      <SectionCard className="divide-y divide-border">
        {transfers.map((transfer) => {
          const from = peopleById.get(transfer.fromId);
          const to = peopleById.get(transfer.toId);
          if (!from || !to) return null;
          return (
            <TransferRow
              key={`${transfer.fromId}-${transfer.toId}`}
              transfer={transfer}
              from={from}
              to={to}
              fromLabel={labels.get(from.id) ?? from.name}
              toLabel={labels.get(to.id) ?? to.name}
              meId={meId}
              highlighted={selected?.from === transfer.fromId && selected.to === transfer.toId}
              canReceiveGuest={canReceive && canReceiveFromGuest(transfer, peopleById, meId)}
              onReceiveGuest={() => onReceiveGuest(from)}
              onSettle={() => onOpenTransfer(transfer)}
            />
          );
        })}
      </SectionCard>
    </section>
  );
}

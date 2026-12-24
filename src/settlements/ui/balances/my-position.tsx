"use client";

import { useState } from "react";
import type { Transfer } from "@/ledger/domain/balances";
import { counterpartyIdOf, type SettlementPerson } from "@/settlements/domain/settlement-people";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";

type MyPositionProps = {
  balanceCents: number;
  transfers: Transfer[];
  peopleById: ReadonlyMap<string, SettlementPerson>;
  labels: ReadonlyMap<string, string>;
  meId: string;
  onOpenTransfer: (transfer: Transfer) => void;
};

export function MyPosition({ balanceCents, transfers, peopleById, labels, meId, onOpenTransfer }: MyPositionProps) {
  const [choosingTransfer, setChoosingTransfer] = useState(false);

  function openTransfer(transfer: Transfer) {
    haptics.tap();
    setChoosingTransfer(false);
    onOpenTransfer(transfer);
  }

  function singleTransferLabel([transfer]: Transfer[]): string {
    const name = peopleById.get(counterpartyIdOf(transfer, meId))?.name ?? "";
    const amount = formatBRL(transfer.amountCents);
    return transfer.fromId === meId ? `Pagar ${amount} para ${name}` : `Cobrar ${amount} de ${name}`;
  }

  return (
    <section
      aria-label="Seu saldo"
      className="flex items-center justify-between gap-3"
    >
      <p className="min-w-0 flex-1 text-base leading-snug">
        {balanceCents === 0 ? (
          "Você está em dia"
        ) : (
          <>
            {balanceCents > 0 ? "Você tem " : "Você deve "}
            <Money
              cents={Math.abs(balanceCents)}
              tone={balanceCents > 0 ? "positive" : "negative"}
              size="md"
              className="text-lg font-bold"
            />
            {balanceCents > 0 && (
              <span className="whitespace-nowrap"> pra receber</span>
            )}
          </>
        )}
      </p>
      {transfers.length === 1 && (
        <Button
          size="sm"
          aria-label={singleTransferLabel(transfers)}
          title={singleTransferLabel(transfers)}
          onClick={() => openTransfer(transfers[0])}
        >
          {balanceCents < 0 ? "Pagar" : "Cobrar"}
        </Button>
      )}
      {transfers.length > 1 && (
        <Popover open={choosingTransfer} onOpenChange={setChoosingTransfer}>
          <PopoverTrigger
            render={<Button size="sm" onClick={() => haptics.tap()} />}
          >
            {balanceCents < 0 ? "Pagar" : "Cobrar"}
          </PopoverTrigger>
          <PopoverContent align="end">
            <PopoverTitle>
              {balanceCents < 0 ? "Pagar para quem?" : "Cobrar de quem?"}
            </PopoverTitle>
            {transfers.map((transfer) => {
              const counterpartyId =
                transfer.fromId === meId ? transfer.toId : transfer.fromId;
              const counterparty = peopleById.get(counterpartyId);
              if (!counterparty) return null;
              return (
                <ListRow
                  key={counterpartyId}
                  title={labels.get(counterpartyId) ?? counterparty.name}
                  trailing={<Money cents={transfer.amountCents} size="sm" />}
                  onClick={() => openTransfer(transfer)}
                  className="rounded-xl px-2"
                />
              );
            })}
          </PopoverContent>
        </Popover>
      )}
    </section>
  );
}

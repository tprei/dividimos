"use client";

import { useReducedMotion } from "framer-motion";
import { ChevronDown, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import type { DebtEdge, Transfer } from "@/ledger/domain/balances";
import type { SettlementPerson } from "@/settlements/domain/settlement-people";
import { DebtGraph } from "@/settlements/ui/balances/debt-graph";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";

export type SelectedTransfer = { from: string; to: string } | null;

type TransferPlanProps = {
  people: SettlementPerson[];
  transfers: Transfer[];
  /** Who owes whom before the payments are simplified. */
  rawTransfers: Transfer[];
  meId: string;
  selected: SelectedTransfer;
  onSelect: (selected: SelectedTransfer) => void;
};

function toEdge(transfer: Transfer): DebtEdge {
  return {
    fromUserId: transfer.fromId,
    toUserId: transfer.toId,
    amountCents: transfer.amountCents,
  };
}

export function TransferPlan({ people, transfers, rawTransfers, meId, selected, onSelect }: TransferPlanProps) {
  const reducedMotion = useReducedMotion();
  const [replayKey, setReplayKey] = useState(0);
  const participants = useMemo(() => {
    const involved = new Set([...rawTransfers, ...transfers].flatMap(({ fromId, toId }) => [fromId, toId]));
    return people.filter((person) => involved.has(person.id));
  }, [rawTransfers, transfers, people]);

  return (
    <details className="group rounded-2xl border bg-card">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Como os pagamentos se simplificam
        <ChevronDown
          className="size-4 shrink-0 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <section aria-label="Plano sugerido" className="px-2 pb-2">
        {!reducedMotion && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Repetir animação"
            onClick={() => {
              haptics.tap();
              setReplayKey((key) => key + 1);
            }}
          >
            <RefreshCw className="size-4" />
          </Button>
        )}
        <div className="rounded-2xl border bg-card p-2">
          <DebtGraph
            participants={participants}
            viewerId={meId}
            edges={transfers.map(toEdge)}
            rawEdges={rawTransfers.map(toEdge)}
            replayKey={replayKey}
            selected={selected}
            onSelectEdge={onSelect}
          />
        </div>
      </section>
    </details>
  );
}

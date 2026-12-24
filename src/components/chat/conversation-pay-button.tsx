"use client";

import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { ModalLoadingSkeleton } from "@/components/shared/skeleton";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/currency";
import type { DebtRow } from "@/lib/ledger/debt-rows";
import { recordSettlement } from "@/lib/sync/encrypted-settlement-mutations";

const PixQrModal = dynamic(
  () =>
    import("@/components/settlement/pix-qr-modal").then((m) => ({
      default: m.PixQrModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> },
);

interface ConversationPayButtonProps {
  groupId: string;
  meId: string;
  counterpartyId: string;
  counterpartyName: string;
  rows: DebtRow[];
}

export function ConversationPayButton({
  groupId,
  meId,
  counterpartyId,
  counterpartyName,
  rows,
}: ConversationPayButtonProps) {
  // Direction frozen at open: the modal tracks the live amount itself, so a
  // balance that clears mid-flight must not flip the payment around.
  const [payMode, setPayMode] = useState<"pay" | "collect" | null>(null);

  const netCents = useMemo(
    () =>
      rows.reduce(
        (sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents),
        0,
      ),
    [rows],
  );
  const departed = rows.some((row) => row.counterpartyDeparted);

  if (departed || (netCents === 0 && payMode === null)) return null;

  const mode: "pay" | "collect" = payMode ?? (netCents < 0 ? "pay" : "collect");
  const absAmount = Math.abs(netCents);
  const recipientUserId = mode === "pay" ? counterpartyId : meId;


  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="gap-1 rounded-md px-2 text-xs"
        aria-label={`${mode === "pay" ? "Pagar" : "Cobrar"} ${formatBRL(absAmount)}`}
        onClick={() => setPayMode(netCents < 0 ? "pay" : "collect")}
      >
        {mode === "pay" ? <ArrowUpRight className="size-3.5" /> : <ArrowDownLeft className="size-3.5" />}
        {mode === "pay" ? "Pagar" : "Cobrar"}
      </Button>

      {payMode !== null && (
        <PixQrModal
          open
          onClose={() => setPayMode(null)}
          recipientName={counterpartyName}
          counterpartyId={counterpartyId}
          counterpartyAvatarUrl={rows[0]?.counterpartyAvatarUrl}
          recipientUserId={recipientUserId}
          groupId={groupId}
          mode={mode}
          onMarkPaid={async (amountCents: number, operationId: string) => {
            await recordSettlement({
              groupId,
              operationId,
              from: { kind: "user", id: mode === "pay" ? meId : counterpartyId },
              toUserId: mode === "pay" ? counterpartyId : meId,
              amountCents,
            });
          }}
          onSettlementComplete={() => setPayMode(null)}
        />
      )}
    </>
  );
}

"use client";

import { Button } from "@/shared/ui/button";
import { Miniature } from "@/shared/ui/miniature";
import { Money } from "@/shared/ui/money";
import { PopoverTitle } from "@/shared/ui/popover";

export function ChargeSuccess({ amountCents, onClose }: { amountCents: number; onClose: () => void }) {
  return (
    <>
      <Miniature kind="cofrinho" sound="cofrinho" className="[--size:9rem]" />

      <PopoverTitle className="mt-2 text-xl">Pagamento recebido</PopoverTitle>
      <Money cents={amountCents} size="lg" tone="positive" className="mt-1" />

      <Button
        variant="outline"
        size="lg"
        onClick={onClose}
        className="mt-5"
      >
        Fechar
      </Button>
    </>
  );
}

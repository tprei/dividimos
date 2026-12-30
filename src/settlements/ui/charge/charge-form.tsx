"use client";

import { QrCode, Zap } from "lucide-react";
import { useState } from "react";
import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { AMOUNT_HINT, CurrencyInput } from "@/shared/ui/currency-input";
import { Input } from "@/shared/ui/input";
import { PopoverTitle } from "@/shared/ui/popover";
import { isPreparing, type QuickCharge } from "./use-quick-charge";

export function ChargeForm({ charge }: { charge: QuickCharge }) {
  const { amountCents, typedDescription, error } = charge;
  const [amountValid, setAmountValid] = useState(true);
  return (
    <>
      <PopoverTitle className="flex items-center gap-1.5 text-base">
        <Zap className="size-4 text-success-text" aria-hidden="true" />
        Cobrar rápido
      </PopoverTitle>

      <div className="mt-2 flex flex-col gap-2">
        <label className="flex h-11 items-center gap-1.5 rounded-panel border border-input bg-card px-3 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <span className="text-lg leading-6 font-semibold text-muted-foreground">R$</span>
          <CurrencyInput
            valueCents={amountCents}
            onChangeCents={charge.setAmountCents}
            onValidityChange={setAmountValid}
            autoFocus
            className="-my-px h-11 min-w-0 flex-1 border-0 bg-transparent p-0 text-left text-2xl font-bold text-foreground shadow-none focus-visible:ring-0 fine-only:text-2xl"
            aria-label="Valor da cobrança"
          />
        </label>
        {!amountValid && (
          <p role="alert" className="text-sm text-destructive-text">
            {AMOUNT_HINT}
          </p>
        )}
        <AmountQuickAdd
          valueCents={amountCents}
          onChangeCents={(cents) => {
            charge.setAmountCents(cents);
            haptics.selectionChanged();
          }}
          increments={[5, 10, 20, 50]}
        />
        <Input
          type="text"
          value={typedDescription}
          onChange={(e) => charge.setDescription(e.target.value)}
          placeholder="Descrição (opcional)"
          aria-label="Descrição (opcional)"
          maxLength={100}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
      </div>

      <Button
        onClick={charge.generate}
        className="mt-3 w-full gap-2"
        disabled={amountCents <= 0 || !amountValid}
        pending={isPreparing(charge)}
        pendingLabel="Gerando QR…"
      >
        <QrCode className="h-4 w-4" />
        Gerar QR
      </Button>
    </>
  );
}

import { CurrencyInput } from "@/shared/ui/currency-input";
import { formatBRL } from "@/shared/kernel/cents";

interface QuickChargeAmountProps {
  counterpartyName: string;
  payerIsSelf: boolean;
  amountCents: number;
  onAmountChange: (valueCents: number) => void;
  isLocked: boolean;
}

export function QuickChargeAmount({
  counterpartyName,
  payerIsSelf,
  amountCents,
  onAmountChange,
  isLocked,
}: QuickChargeAmountProps) {
  return (
    <div className="mb-3 text-center">
      <div className="mb-1 text-xs text-muted-foreground">
        {payerIsSelf ? `Cobrar de ${counterpartyName}` : `Devo a ${counterpartyName}`}
      </div>
      <div className="flex items-center justify-center gap-1">
        <span className="text-lg font-bold text-muted-foreground">R$</span>
        <CurrencyInput
          valueCents={amountCents}
          onChangeCents={onAmountChange}
          disabled={isLocked}
          aria-label="Valor total"
          className="w-32 text-3xl font-bold fine-only:text-3xl"
          autoFocus
          data-testid="quick-charge-amount"
        />
      </div>
      {amountCents > 0 && (
        <div className="mt-1 text-xs text-muted-foreground" data-testid="quick-charge-preview">
          {formatBRL(amountCents)}
        </div>
      )}
    </div>
  );
}

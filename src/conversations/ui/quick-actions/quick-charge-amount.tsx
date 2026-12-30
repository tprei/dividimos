import { AMOUNT_HINT, CurrencyInput } from "@/shared/ui/currency-input";
import { formatBRL } from "@/shared/kernel/cents";

interface QuickChargeAmountProps {
  counterpartyName: string | null;
  payerIsSelf: boolean;
  amountCents: number;
  onAmountChange: (valueCents: number) => void;
  amountValid: boolean;
  onValidityChange: (valid: boolean) => void;
  isLocked: boolean;
}

export function QuickChargeAmount({
  counterpartyName,
  payerIsSelf,
  amountCents,
  onAmountChange,
  amountValid,
  onValidityChange,
  isLocked,
}: QuickChargeAmountProps) {
  let heading = "Escolha com quem";
  if (counterpartyName !== null) heading = payerIsSelf ? `Cobrar de ${counterpartyName}` : `Devo a ${counterpartyName}`;
  return (
    <div className="mb-3 text-center">
      <div className="mb-1 text-xs text-muted-foreground">{heading}</div>
      <div className="flex items-center justify-center gap-1">
        <span className="text-lg font-bold text-muted-foreground">R$</span>
        <CurrencyInput
          valueCents={amountCents}
          onChangeCents={onAmountChange}
          onValidityChange={onValidityChange}
          disabled={isLocked}
          aria-label="Valor total"
          className="w-48 min-w-0 shrink px-2 text-3xl font-bold fine-only:text-3xl large-text:text-2xl"
          autoFocus
          data-testid="quick-charge-amount"
        />
      </div>
      {!amountValid && (
        <p role="alert" className="mt-1 text-xs text-destructive-text">
          {AMOUNT_HINT}
        </p>
      )}
      {amountValid && amountCents > 0 && (
        <div className="mt-1 text-xs text-muted-foreground" data-testid="quick-charge-preview">
          {formatBRL(amountCents)}
        </div>
      )}
    </div>
  );
}

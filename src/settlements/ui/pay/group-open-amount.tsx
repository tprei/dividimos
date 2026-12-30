import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { cn } from "@/shared/ui/cn";
import { CurrencyInput } from "@/shared/ui/currency-input";

/** Any amount at all, for a payment that is not part of a debt or goes past it. */
export function GroupOpenAmount({
  label,
  cents,
  onChange,
  onValidityChange,
  disabled,
  note,
}: {
  label: string;
  cents: number;
  onChange: (cents: number) => void;
  onValidityChange: (valid: boolean) => void;
  disabled: boolean;
  note: string | null;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <div className="flex items-baseline justify-center gap-1.5">
        <span aria-hidden="true" className="text-xl font-bold text-muted-foreground">
          R$
        </span>
        <CurrencyInput
          autoFocus
          aria-label={label}
          valueCents={cents}
          onChangeCents={onChange}
          onValidityChange={onValidityChange}
          disabled={disabled}
          className={cn(
            "h-12 w-40 rounded-none border-0 border-b-2 border-border bg-transparent px-1 text-4xl font-bold focus-visible:border-primary focus-visible:ring-0 fine-only:text-4xl",
            cents === 0 && "text-muted-foreground/70",
          )}
          data-testid="group-payment-amount"
        />
      </div>
      {note && (
        <p className="text-sm text-muted-foreground" data-testid="group-payment-overpay-note">
          {note}
        </p>
      )}
      <div className="keyboard:hidden">
        <AmountQuickAdd valueCents={cents} onChangeCents={onChange} disabled={disabled} />
      </div>
    </div>
  );
}

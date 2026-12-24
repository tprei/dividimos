import { PersonLabel } from "@/people/ui/person-label";

interface QuickChargePayerProps {
  payerIsSelf: boolean;
  onPayerChange: (payerIsSelf: boolean) => void;
  isLocked: boolean;
  labels: Map<string, string>;
  currentUserHandle: string;
  counterpartyName: string;
  counterpartyHandle: string;
}

export function QuickChargePayer({
  payerIsSelf,
  onPayerChange,
  isLocked,
  labels,
  currentUserHandle,
  counterpartyName,
  counterpartyHandle,
}: QuickChargePayerProps) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 text-xs text-muted-foreground">Quem pagou?</div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onPayerChange(true)}
          disabled={isLocked}
          className={`min-h-11 flex-1 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 ${
            payerIsSelf
              ? "border-primary bg-primary/10 text-primary-text"
              : "border-border bg-background text-muted-foreground hover:border-primary/30"
          }`}
          data-testid="quick-charge-payer-self"
        >
          <PersonLabel name={labels.get(currentUserHandle) ?? "Você"} nameClassName="text-sm" />
        </button>
        <button
          type="button"
          onClick={() => onPayerChange(false)}
          disabled={isLocked}
          className={`min-h-11 flex-1 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 ${
            !payerIsSelf
              ? "border-primary bg-primary/10 text-primary-text"
              : "border-border bg-background text-muted-foreground hover:border-primary/30"
          }`}
          data-testid="quick-charge-payer-other"
        >
          <PersonLabel name={counterpartyName} overrideName={labels.get(counterpartyHandle)} nameClassName="text-sm" />
        </button>
      </div>
    </div>
  );
}

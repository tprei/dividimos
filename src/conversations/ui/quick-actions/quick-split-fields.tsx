import { Equal, Hash, Percent } from "lucide-react";
import { PersonLabel } from "@/people/ui/person-label";
import { Input } from "@/shared/ui/input";
import { CurrencyInput } from "@/shared/ui/currency-input";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import type { QuickSplitParticipant } from "@/conversations/domain/quick-split-rules";

const SPLIT_METHODS: { key: DivisionMethod; icon: React.ElementType; label: string }[] = [
  { key: "equal", icon: Equal, label: "Igual" },
  { key: "percentage", icon: Percent, label: "%" },
  { key: "fixed", icon: Hash, label: "Fixo" },
];

interface QuickSplitFieldsProps {
  title: string;
  onTitleChange: (value: string) => void;
  totalCents: number;
  onTotalCentsChange: (valueCents: number) => void;
  onAmountValidityChange: (valid: boolean) => void;
  isAmountValid: boolean;
  payerId: string;
  currentUserId: string;
  counterpartyId: string;
  onPayerChange: (payerId: string) => void;
  splitMethod: DivisionMethod;
  onSplitMethodChange: (method: DivisionMethod) => void;
  isLocked: boolean;
  participants: QuickSplitParticipant[];
}

export function QuickSplitFields({
  title,
  onTitleChange,
  totalCents,
  onTotalCentsChange,
  onAmountValidityChange,
  isAmountValid,
  payerId,
  currentUserId,
  counterpartyId,
  onPayerChange,
  splitMethod,
  onSplitMethodChange,
  isLocked,
  participants,
}: QuickSplitFieldsProps) {
  return (
    <>
      <div>
        <Input
          type="text"
          placeholder="O que estão dividindo?"
          aria-label="Nome da conta"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          disabled={isLocked}
          data-testid="quick-split-title"
        />
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          Valor total
        </label>
        <div className="flex h-11 items-center rounded-panel border border-input bg-card focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-[input[aria-invalid]]:border-destructive has-[input[aria-invalid]]:ring-3 has-[input[aria-invalid]]:ring-destructive/20">
          <span className="pl-3 text-base leading-6 font-bold text-muted-foreground">R$</span>
          <CurrencyInput
            valueCents={totalCents}
            onChangeCents={onTotalCentsChange}
            onValidityChange={onAmountValidityChange}
            aria-label="Valor total"
            disabled={isLocked}
            className="-my-px h-11 min-w-0 flex-1 border-0 bg-transparent pl-1.5 text-left text-lg font-bold focus-visible:ring-0 fine-only:text-lg"
            data-testid="quick-split-amount"
          />
        </div>
        {!isAmountValid && (
          <p className="mt-1 text-xs text-destructive-text">
            Valor inválido. Escreva assim: 10,50
          </p>
        )}
      </div>

      <div>
        <div className="mb-1.5 block text-xs font-medium text-muted-foreground">Quem pagou?</div>
        <div role="radiogroup" aria-label="Quem pagou?" className="flex gap-2">
          <button
            type="button"
            role="radio"
            aria-checked={payerId === currentUserId}
            onClick={() => onPayerChange(currentUserId)}
            disabled={isLocked}
            className={`min-h-11 min-w-0 flex-1 rounded-lg border px-3 py-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-50 ${
              payerId === currentUserId
                ? "border-primary bg-primary/10 text-primary-text"
                : "border-border bg-background text-muted-foreground hover:border-primary/30"
            }`}
            data-testid="quick-split-payer-self"
          >
            <PersonLabel name="Você" nameClassName="text-sm truncate" />
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={payerId === counterpartyId}
            onClick={() => onPayerChange(counterpartyId)}
            disabled={isLocked}
            className={`min-h-11 min-w-0 flex-1 rounded-lg border px-3 py-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-50 ${
              payerId === counterpartyId
                ? "border-primary bg-primary/10 text-primary-text"
                : "border-border bg-background text-muted-foreground hover:border-primary/30"
            }`}
            data-testid="quick-split-payer-other"
          >
            <PersonLabel name={participants[1].name} nameClassName="text-sm truncate" />
          </button>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
          Como dividir?
        </label>
        <div className="flex rounded-xl bg-muted/50 p-1" data-testid="quick-split-method-selector">
          {SPLIT_METHODS.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => onSplitMethodChange(m.key)}
              disabled={isLocked}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-all ${
                splitMethod === m.key
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              data-testid={`split-method-${m.key}`}
            >
              <m.icon className="h-3.5 w-3.5" />
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

import { motion } from "framer-motion";
import { Money } from "@/shared/ui/money";
import { Input } from "@/shared/ui/input";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { popIn } from "@/shared/ui/animations";
import { FULL_PERCENT_BASIS_POINTS, percentText } from "@/expenses/domain/item-division";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import type {
  QuickSplitParticipant,
  QuickSplitShareAmounts,
} from "@/conversations/domain/quick-split-rules";

interface QuickSplitPreviewProps {
  splitMethod: DivisionMethod;
  totalCents: number;
  shares: QuickSplitShareAmounts | null;
  isAmountValid: boolean;
  isLocked: boolean;
  participants: QuickSplitParticipant[];
  myPercentage: string;
  onMyPercentageChange: (value: string) => void;
  myFixedCents: number;
  onMyFixedCentsChange: (valueCents: number) => void;
  percentageBasisPoints: number | null;
  percentageWarning: string | null;
  fixedWarning: string | null;
}

export function QuickSplitPreview({
  splitMethod,
  totalCents,
  shares,
  isAmountValid,
  isLocked,
  participants,
  myPercentage,
  onMyPercentageChange,
  myFixedCents,
  onMyFixedCentsChange,
  percentageBasisPoints,
  percentageWarning,
  fixedWarning,
}: QuickSplitPreviewProps) {
  return (
    <motion.div
      variants={popIn} initial="hidden" animate="visible"
      className="space-y-2"
      data-testid="quick-split-preview"
    >
      {splitMethod === "equal" && (
        <div className="rounded-xl border bg-card/50 p-3 min-h-[88px] flex flex-col justify-center">
          {isAmountValid && shares ? (
            participants.map((p, i) => (
              <div key={p.id} className="flex items-center justify-between py-1 text-sm">
                <span>{p.name}</span>
                <Money cents={shares[i].shareAmountCents} size="sm" />
              </div>
            ))
          ) : (
            <p className="text-center text-xs text-destructive-text">
              Valor inválido. Escreva assim: 10,50
            </p>
          )}
        </div>
      )}

      {splitMethod === "percentage" && (
        <div className="rounded-xl border bg-card/50 p-3 space-y-3 min-h-[88px]">
          <div className="flex items-center gap-3">
            <span className="text-sm flex-1">Você</span>
            <div className="flex items-center gap-1 w-24">
              <Input
                type="text"
                inputMode="decimal"
                placeholder="50"
                aria-label="Sua porcentagem"
                value={myPercentage}
                onChange={(e) => onMyPercentageChange(e.target.value)}
                disabled={isLocked}
                className="h-11 text-right text-base"
                aria-invalid={percentageWarning ? true : undefined}
                aria-describedby="quick-split-percent-error"
                data-testid="quick-split-my-percentage"
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
            {shares && isAmountValid && (
              <Money cents={shares[0].shareAmountCents} size="sm" className="w-20 text-right" />
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm flex-1">{participants[1].name}</span>
            <div className="flex items-center gap-1 w-24">
              <span className="w-full text-right text-sm tabular-nums">
                {percentageBasisPoints === null
                  ? "—"
                  : percentText(FULL_PERCENT_BASIS_POINTS - percentageBasisPoints).replace(/,00$/, "")}
              </span>
              <span className="text-sm text-muted-foreground">%</span>
            </div>
            {shares && isAmountValid && (
              <Money cents={shares[1].shareAmountCents} size="sm" className="w-20 text-right" />
            )}
          </div>
          {!isAmountValid && (
            <p className="text-xs text-destructive-text">
              Valor inválido. Escreva assim: 10,50
            </p>
          )}
          {percentageWarning && (
            <p className="text-xs text-destructive-text" id="quick-split-percent-error">
              {percentageWarning}
            </p>
          )}
        </div>
      )}

      {splitMethod === "fixed" && (
        <div className="rounded-xl border bg-card/50 p-3 space-y-3">
          <div className="flex items-center gap-3">
            <span className="text-sm flex-1">Você</span>
            <div className="flex items-center gap-1 w-28">
              <span className="text-sm text-muted-foreground">R$</span>
              <CurrencyInput
                valueCents={myFixedCents}
                onChangeCents={onMyFixedCentsChange}
                disabled={isLocked}
                aria-label="Seu valor fixo"
                className="h-11 w-full text-right text-base rounded-lg border border-input bg-transparent px-2.5 py-1 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                data-testid="quick-split-my-fixed"
              />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm">{participants[1].name}</span>
            <Money cents={Math.max(0, totalCents - myFixedCents)} size="sm" />
          </div>
          {fixedWarning && (
            <p className="text-xs text-warning-text">{fixedWarning}</p>
          )}
        </div>
      )}
    </motion.div>
  );
}

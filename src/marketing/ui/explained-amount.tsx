import { useId } from "react";
import type { AmountExplanation, AmountOperand } from "@/expenses/domain/amount-explanation";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";
import { Money, type MoneyProps } from "@/shared/ui/money";
import styles from "./explained-amount.module.css";
import { useCountUp } from "./use-count-up";

const SIGNS: Record<AmountOperand["op"], string> = { start: "", add: "+", subtract: "−", divide: "÷", multiply: "×" };

interface ExplainedAmountProps {
  label: string;
  explanation: AmountExplanation;
  size?: MoneyProps["size"];
}

export function ExplainedAmount({ label, explanation, size }: ExplainedAmountProps) {
  const id = useId();
  const { operands, resultCents } = explanation;
  const shown = useCountUp(resultCents);
  if (operands.length === 0) return <Money cents={shown} size={size} className={styles.plain} />;
  const spoken = formatBRL(resultCents).replace("\u00a0", " ");
  return (
    <>
      <button type="button" popoverTarget={id} aria-label={`${spoken}, ver cálculo`} className={styles.amount}>
        <Money cents={shown} size={size} className={styles.underline} />
      </button>
      <div id={id} popover="auto" role="group" aria-label={`Cálculo de ${spoken}`} className={styles.calculation}>
        <dl>
          {operands.map((operand) => (
            <div key={operand.label}>
              <dt>
                <span aria-hidden="true">{SIGNS[operand.op]}</span>
                {operand.label}
              </dt>
              <dd>{operand.cents !== undefined && formatBRL(operand.cents)}</dd>
            </div>
          ))}
          <div className={cn(styles.result)}>
            <dt>
              <span aria-hidden="true">=</span>
              {label}
            </dt>
            <dd>{formatBRL(resultCents)}</dd>
          </div>
        </dl>
      </div>
    </>
  );
}

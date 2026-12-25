import { Check } from "lucide-react";
import type { IntroPerson } from "@/account/domain/intro-demo-expense";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";
import { PAYER } from "./split-state";
import type { StoryStep } from "./story-step";
import styles from "./story-seat.module.css";

interface StorySeatProps {
  person: IntroPerson;
  step: StoryStep;
  cents: number;
  receivesCents: number;
  chosen: boolean;
  onTap: () => void;
}

/** A person's third of the bill. It keeps its place from the split until it is paid. */
export function StorySeat({ person, step, cents, receivesCents, chosen, onTap }: StorySeatProps) {
  const settling = step === "settle";
  const receives = person === PAYER;
  const verb = receives ? "recebe" : "deve";

  return (
    <button type="button" data-seat={person.id} aria-pressed={chosen} onClick={onTap} className={styles.seat}>
      <span className={styles.name}>{settling ? `${person.name} ${verb}` : person.name}</span>
      <span className={cn(styles.amount, settling && (receives ? styles.receives : styles.owes))}>
        {formatBRL(settling && receives ? receivesCents : cents)}
      </span>
      {settling && (
        <span className={styles.paid}>
          <Check strokeWidth={3.5} />
          {receives ? "Recebeu" : "Pago"}
        </span>
      )}
    </button>
  );
}

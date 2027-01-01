import { useId } from "react";
import { sentenceStart } from "@/people/domain/display-name";
import type { DebtAfter } from "@/settlements/domain/debts-after";
import { cn } from "@/shared/ui/cn";
import { Money, type MoneyProps } from "@/shared/ui/money";

export interface DebtsAfterProps {
  /** When these debts start to count, such as "Depois de excluir". */
  heading: string;
  /** Empty when nobody will owe the viewer. */
  debts: readonly DebtAfter[];
  viewerId: string;
  /** Short name of anyone but the viewer. */
  nameOf: (personId: string) => string;
}

function DebtRow({
  debt: { from, to, amountCents },
  viewerId,
  nameOf,
}: { debt: DebtAfter } & Pick<DebtsAfterProps, "viewerId" | "nameOf">) {
  let sentence = `${sentenceStart(nameOf(from.id))} deve pra ${nameOf(to.id)}`;
  let tone: MoneyProps["tone"] = "neutral";
  if (from.id === viewerId) {
    sentence = `Você deve pra ${nameOf(to.id)}`;
    tone = "negative";
  } else if (to.id === viewerId) {
    sentence = `${sentenceStart(nameOf(from.id))} te deve`;
    tone = "positive";
  }
  const weight = tone === "neutral" ? "font-normal" : "font-bold";
  return (
    <li
      className={cn(
        "flex flex-wrap items-baseline gap-x-2 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200",
        weight,
      )}
    >
      <span className="min-w-0 wrap-anywhere">{sentence}</span>
      <Money cents={amountCents} tone={tone} className={cn("ml-auto", weight)} />
    </li>
  );
}

/** Who owes whom once a bill is saved or deleted. */
export function DebtsAfter({ heading, debts, viewerId, nameOf }: DebtsAfterProps) {
  const headingId = useId();
  return (
    <div className="space-y-1.5">
      <p
        id={headingId}
        className="flex items-center gap-2.5 text-xs leading-4 text-muted-foreground after:h-px after:flex-1 after:bg-border"
      >
        {heading}
      </p>
      {debts.length === 0 ? (
        <p className="text-base leading-6">Ninguém fica te devendo por isso</p>
      ) : (
        <ul aria-labelledby={headingId} className="space-y-1.5 text-base leading-6">
          {debts.map((debt) => (
            <DebtRow key={`${debt.from.id}-${debt.to.id}`} debt={debt} viewerId={viewerId} nameOf={nameOf} />
          ))}
        </ul>
      )}
    </div>
  );
}

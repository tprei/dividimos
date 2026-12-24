import type { MoneyRead } from "@/groups/application/money-read";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { formatBRL } from "@/shared/kernel/cents";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";

export interface PersonBalanceCardProps {
  personName: string;
  firstName: string;
  read: MoneyRead;
  netCents: number;
  retrying: boolean;
  onRetry: () => void;
  onSettle?: (anchor: HTMLElement) => void;
}

const boxClass = "min-h-21 items-center gap-x-4 gap-y-3 p-4";

function BalanceContent({ personName, firstName, read, netCents, retrying, onRetry, onSettle }: PersonBalanceCardProps) {
  if (read === "error") {
    return (
      <div className={`flex justify-center ${boxClass}`}>
        <MoneyReadState status="error" variant="inline" retrying={retrying} onRetry={onRetry} />
      </div>
    );
  }
  if (read !== "ready") {
    const title = `Saldo com ${firstName}`;
    return (
      <div className={`flex justify-between ${boxClass}`}>
        <p title={title} className="min-w-0 truncate text-sm font-semibold text-muted-foreground">{title}</p>
        <span className="shrink-0">
          <MoneyReadState status={read} variant="inline" />
        </span>
      </div>
    );
  }
  if (netCents === 0) {
    return (
      <div className={`flex ${boxClass}`}>
        <BrandMark from="logo" state="even" className="size-10" />
        <p className="min-w-0 text-lg font-bold">Vocês estão quites</p>
      </div>
    );
  }
  const owes = netCents < 0;
  const amount = formatBRL(Math.abs(netCents));
  return (
    <div className={`flex flex-wrap justify-between ${boxClass}`}>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground break-words">{owes ? `Você deve pra ${firstName}` : `${firstName} te deve`}</p>
        <Money cents={Math.abs(netCents)} size="lg" tone={owes ? "negative" : "positive"} className="block leading-8" />
      </div>
      {onSettle && (
        <Button
          size="lg"
          className="px-6 large-text:w-full"
          aria-label={owes ? `Pagar ${amount} para ${personName}` : `Cobrar ${amount} de ${personName}`}
          onClick={(event) => onSettle(event.currentTarget)}
        >
          {owes ? "Pagar" : "Cobrar"}
        </Button>
      )}
    </div>
  );
}

export function PersonBalanceCard(props: PersonBalanceCardProps) {
  return (
    <section aria-label="Saldo" aria-busy={props.read === "loading" || undefined}>
      <SectionCard>
        <BalanceContent {...props} />
      </SectionCard>
    </section>
  );
}

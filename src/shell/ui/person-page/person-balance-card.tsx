import type { MoneyRead } from "@/groups/application/money-read";
import { netDebtCents, type DebtRow } from "@/groups/domain/debts";
import { FrozenDebtLines } from "@/groups/ui/frozen-debt-lines";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { payableDebts } from "@/settlements/ui/pay/use-debt-payment";
import { formatBRL } from "@/shared/kernel/cents";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";

export interface PersonBalanceCardProps {
  personName: string;
  firstName: string;
  read: MoneyRead;
  /** What the viewer has open with this person, people who left included. */
  debts: readonly DebtRow[];
  retrying: boolean;
  onRetry: () => void;
  onSettle?: (anchor: HTMLElement) => void;
}

const boxClass = "min-h-21 items-center gap-x-4 gap-y-3 p-4";

function OpenBalance({
  personName,
  firstName,
  debts,
  onSettle,
}: Pick<PersonBalanceCardProps, "personName" | "firstName" | "debts" | "onSettle">) {
  const netCents = netDebtCents(debts);
  const owes = netCents < 0;
  const amount = formatBRL(Math.abs(netCents));
  let label = `Acertar com ${personName}`;
  let action = "Acertar";
  if (netCents !== 0) {
    label = owes ? `Pagar ${amount} para ${personName}` : `Cobrar ${amount} de ${personName}`;
    action = owes ? "Pagar" : "Cobrar";
  }
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className={netCents === 0 ? "min-w-0 flex-1 basis-40" : "min-w-0"}>
        {netCents === 0 ? (
          <>
            <p className="text-lg font-bold break-words">Um deve pro outro</p>
            <p className="text-sm text-muted-foreground break-words">As contas se anulam, mas continuam em aberto.</p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground break-words">
              {owes ? `Você deve pra ${firstName}` : `${firstName} te deve`}
            </p>
            <Money
              cents={Math.abs(netCents)}
              size="lg"
              tone={owes ? "negative" : "positive"}
              className="block leading-8"
            />
          </>
        )}
      </div>
      {onSettle && (
        <Button
          size="lg"
          className="px-6 large-text:w-full"
          aria-label={label}
          onClick={(event) => onSettle(event.currentTarget)}
        >
          {action}
        </Button>
      )}
    </div>
  );
}

function BalanceContent({ personName, firstName, read, debts, retrying, onRetry, onSettle }: PersonBalanceCardProps) {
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
        <p title={title} className="min-w-0 truncate text-sm font-semibold text-muted-foreground">
          {title}
        </p>
        <span className="shrink-0">
          <MoneyReadState status={read} variant="inline" />
        </span>
      </div>
    );
  }
  if (debts.length === 0) {
    return (
      <div className={`flex ${boxClass}`}>
        <BrandMark from="logo" state="even" className="size-10" />
        <p className="min-w-0 text-lg font-bold">Vocês estão quites</p>
      </div>
    );
  }
  const payable = payableDebts(debts);
  return (
    <div className="flex min-h-21 flex-col justify-center gap-3 p-4">
      {payable.length > 0 && (
        <OpenBalance personName={personName} firstName={firstName} debts={payable} onSettle={onSettle} />
      )}
      <FrozenDebtLines debts={debts} className="justify-between text-sm" />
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

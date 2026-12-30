import type { DebtRow } from "@/groups/domain/debts";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { PixBubble, PixBubbleSkeleton } from "./pix-bubble";
import type { PixPeople } from "./use-pix-people";

const NO_DEBTS: Record<PaymentMode, string> = {
  pay: "Você não está devendo pra ninguém.",
  collect: "Ninguém está te devendo.",
};

export interface PixPeopleListProps {
  mode: PaymentMode;
  people: PixPeople;
  onDebt: (debt: DebtRow) => void;
}

/** Everyone with a debt in this direction, because a comprovante usually settles one. */
export function PixPeopleList({ mode, people, onDebt }: PixPeopleListProps) {
  const { debts, names, read } = people;
  return (
    <div className="space-y-2.5">
      {debts.map((debt) => (
        <PixBubble
          key={`${debt.groupId}:${debt.counterpartyId}`}
          mode={mode}
          debt={debt}
          name={names.get(debt.counterpartyId) ?? debt.counterpartyName}
          onPick={() => onDebt(debt)}
        />
      ))}
      {read === "ready" && debts.length === 0 && (
        <p className="text-center text-base text-muted-foreground">{NO_DEBTS[mode]}</p>
      )}
      {read === "loading" && <Loading mode={mode} rows={debts.length > 0 ? 1 : 2} />}
      <UnreadGroups people={people} />
    </div>
  );
}

function Loading({ mode, rows }: { mode: PaymentMode; rows: number }) {
  return (
    <div role="status" aria-label="Carregando saldos" className="space-y-2.5">
      {Array.from({ length: rows }, (_, row) => <PixBubbleSkeleton key={row} mode={mode} />)}
    </div>
  );
}

function UnreadGroups({ people: { read, retry, retrying } }: { people: PixPeople }) {
  if (read === "locked") {
    return <p className="text-center text-sm text-muted-foreground">Alguns grupos ainda não abriram neste aparelho.</p>;
  }
  if (read !== "error") return null;
  return (
    <div className="flex justify-center">
      <MoneyReadState status="error" variant="inline" retrying={retrying} onRetry={retry} />
    </div>
  );
}

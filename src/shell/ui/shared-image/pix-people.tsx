import { useRouter } from "next/navigation";
import type { DebtRow } from "@/groups/domain/debts";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { EmptyState } from "@/shared/ui/empty-state";
import { PixBubble, PixBubbleSkeleton, SomeoneElse } from "./pix-bubble";
import { PixOtherPeople, type OtherPerson } from "./pix-other-people";
import type { PixPeople } from "./use-pix-people";

const NO_DEBTS: Record<PaymentMode, string> = {
  pay: "Você não está devendo pra ninguém.",
  collect: "Ninguém está te devendo.",
};

export interface PixPeopleListProps {
  mode: PaymentMode;
  people: PixPeople;
  someoneElse: boolean;
  onSomeoneElse: () => void;
  onDebt: (debt: DebtRow) => void;
  onOther: (other: OtherPerson) => void;
}

/** Debts first, because a comprovante usually settles one. Everybody else is one tap away. */
export function PixPeopleList({ mode, people, someoneElse, onSomeoneElse, onDebt, onOther }: PixPeopleListProps) {
  const { debts, names, others, read } = people;
  const loading = read === "loading";

  if (!someoneElse && debts.length > 0) {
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
        {loading && <Loading mode={mode} rows={1} />}
        <UnreadGroups people={people} />
        <SomeoneElse mode={mode} onPick={onSomeoneElse} />
      </div>
    );
  }

  if (others.length === 0 && read === "ready") return <NobodyYet />;
  // Who the person owes may still show up, and it is most likely who they are looking for.
  const waitsForDebts = loading && !someoneElse;
  return (
    <div className="space-y-5">
      {!someoneElse && read === "ready" && (
        <p className="text-center text-base text-muted-foreground">{NO_DEBTS[mode]}</p>
      )}
      {loading && <Loading mode={mode} rows={2} />}
      <UnreadGroups people={people} />
      {others.length > 0 && !waitsForDebts && <PixOtherPeople circles={others} onPick={onOther} />}
    </div>
  );
}

function Loading({ mode, rows }: { mode: PaymentMode; rows: number }) {
  return (
    <div role="status" aria-label="Carregando saldos" className="space-y-2.5">
      {Array.from({ length: rows }, (_, row) => (
        <PixBubbleSkeleton key={row} mode={mode} />
      ))}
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

function NobodyYet() {
  const router = useRouter();
  return (
    <EmptyState
      miniature="papo"
      title="Ninguém por aqui ainda"
      description="Pra registrar um Pix, a pessoa precisa estar num grupo com você."
      actionLabel="Ver grupos"
      onAction={() => router.push("/app/groups")}
    />
  );
}

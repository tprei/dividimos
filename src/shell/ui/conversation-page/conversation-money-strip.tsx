import type { ReactNode } from "react";
import { ChatBalanceStrip } from "@/conversations/ui/thread/chat-balance-strip";
import type { DirectCounterparty } from "@/groups/application/direct-group";
import type { MoneyRead } from "@/groups/application/money-read";
import type { DebtRow } from "@/groups/domain/debts";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { firstNameOf } from "@/people/domain/display-name";
import { DebtPayButton } from "@/settlements/ui/pay/debt-pay-button";

function QuietStrip({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-center border-y border-border bg-muted/40 px-4 py-0.5">
      <p className="text-center text-xs text-muted-foreground">{children}</p>
    </div>
  );
}

type ConversationMoneyStripProps = {
  meId: string;
  counterparty: DirectCounterparty;
  declined: boolean;
  locked: boolean;
  moneyRead: MoneyRead;
  netCents: number;
  debtRows: DebtRow[];
  retrying: boolean;
  onRetry: () => void;
};

function Balance(props: ConversationMoneyStripProps) {
  const { meId, counterparty, declined, locked, moneyRead, netCents, debtRows, retrying, onRetry } = props;
  const { person } = counterparty;
  const askForAccess = useAskForAccess();
  if (locked) return <LockedGroupNotice personName={firstNameOf(person.name)} onAsk={askForAccess} />;
  if (declined) return null;
  const ready = moneyRead === "ready";
  return (
    <ChatBalanceStrip
      netCents={netCents}
      owedLabel={`${firstNameOf(person.name)} te deve`}
      debts={debtRows}
      action={<DebtPayButton meId={meId} debts={debtRows} ready={ready} />}
      unread={ready ? null : (
        <MoneyReadState status={moneyRead} variant="inline" retrying={retrying} onRetry={onRetry} />
      )}
      className={ready ? undefined : "min-h-13.5"}
    />
  );
}

/** What stands between the header and the messages: the balance, or why there is none. */
export function ConversationMoneyStrip(props: ConversationMoneyStripProps) {
  const { counterparty, locked, moneyRead, netCents } = props;
  if (counterparty.status === "invited") {
    return <QuietStrip>Aguardando @{counterparty.person.handle} aceitar o convite</QuietStrip>;
  }
  return (
    <>
      <Balance {...props} />
      {!locked && moneyRead === "ready" && counterparty.status === "departed" && netCents === 0 && (
        <QuietStrip>Essa pessoa não participa mais desta conversa. O histórico foi mantido.</QuietStrip>
      )}
    </>
  );
}

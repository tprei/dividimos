import type { ReactNode } from "react";
import { ChatBalanceStrip, ChatStrip } from "@/conversations/ui/thread/chat-balance-strip";
import type { DirectCounterparty } from "@/groups/application/direct-group";
import type { MoneyRead } from "@/groups/application/money-read";
import type { DebtRow } from "@/groups/domain/debts";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { firstNameOf } from "@/people/domain/display-name";
import { ConversationPayButton } from "@/settlements/ui/pay/conversation-pay-button";

function QuietStrip({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-center border-y border-border bg-muted/40 px-4 py-0.5">
      <p className="text-center text-xs text-muted-foreground">{children}</p>
    </div>
  );
}

type ConversationMoneyStripProps = {
  groupId: string;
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
  const { groupId, meId, counterparty, declined, locked, moneyRead, netCents, debtRows, retrying, onRetry } = props;
  const { person, status } = counterparty;
  const askForAccess = useAskForAccess();
  if (locked) return <LockedGroupNotice personName={firstNameOf(person.name)} onAsk={askForAccess} />;
  if (declined) return null;
  if (moneyRead !== "ready") {
    return (
      <ChatStrip className="min-h-13.5">
        <MoneyReadState status={moneyRead} variant="inline" retrying={retrying} onRetry={onRetry} />
      </ChatStrip>
    );
  }
  return (
    <ChatBalanceStrip
      netCents={netCents}
      owedLabel={`${firstNameOf(person.name)} te deve`}
      departedLabel={status === "departed" ? `${person.name} · saiu do grupo` : undefined}
      action={
        <ConversationPayButton
          groupId={groupId}
          meId={meId}
          counterpartyId={person.id}
          counterpartyName={person.name}
          rows={debtRows}
        />
      }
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

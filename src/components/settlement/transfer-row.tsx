"use client";

import { ArrowRight } from "lucide-react";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import { Money } from "@/components/shared/money";
import { PersonLabel } from "@/components/shared/person-label";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { haptics } from "@/hooks/use-haptics";
import { formatBRL } from "@/lib/currency";
import { cn } from "@/lib/utils";
import type { Transfer } from "@/ledger/domain/balances";
import type { SettlementPerson } from "./consolidated-balance-card";

interface TransferRowProps {
  transfer: Transfer;
  from: SettlementPerson;
  to: SettlementPerson;
  fromLabel: string;
  toLabel: string;
  meId: string;
  highlighted: boolean;
  canReceiveGuest: boolean;
  onPay: () => void;
  onCollect: () => void;
  onReceiveGuest: () => void;
}

export function TransferRow({
  transfer,
  from,
  to,
  fromLabel,
  toLabel,
  meId,
  highlighted,
  canReceiveGuest,
  onPay,
  onCollect,
  onReceiveGuest,
}: TransferRowProps) {
  const pendingCounterparty =
    (transfer.fromId === meId && to.isPending) ||
    (transfer.toId === meId && from.isPending);
  const guestInvolved = from.isGuest || to.isGuest;
  const departedInvolved = from.isDeparted || to.isDeparted;
  const iPay = transfer.fromId === meId && !to.isPending && !guestInvolved && !departedInvolved;
  const iReceive =
    transfer.toId === meId && transfer.fromKind === "user" && !from.isPending && !departedInvolved;
  const actionable = iPay || iReceive || canReceiveGuest;
  const fromStatus = from.isDeparted ? (from.isGuest ? "Saldo congelado" : "saiu do grupo") : undefined;
  const toStatus = to.isDeparted ? (to.isGuest ? "Saldo congelado" : "saiu do grupo") : undefined;
  let statusLabel = "Outro pagamento";
  if (iPay) statusLabel = "Pagar";
  else if (iReceive) statusLabel = "Cobrar";
  else if (fromStatus || toStatus) statusLabel = fromStatus ?? toStatus ?? statusLabel;
  else if (pendingCounterparty) statusLabel = "Aguardando o convite";
  else if (guestInvolved && (transfer.fromId === meId || transfer.toId === meId))
    statusLabel = "Combinar fora do app";
  const rowLabel = `${statusLabel}: ${from.name} paga ${formatBRL(
    transfer.amountCents
  )} para ${to.name}`;
  const actionLabel = iPay
    ? `Pagar ${formatBRL(transfer.amountCents)} para ${to.name}`
    : `Cobrar ${formatBRL(transfer.amountCents)} de ${from.name}`;
  let amountTone: "negative" | "positive" | "neutral" = "neutral";
  if (iPay) amountTone = "negative";
  else if (iReceive || canReceiveGuest) amountTone = "positive";
  return (
    <div
      id={`transfer-${transfer.fromId}-${transfer.toId}`}
      aria-label={actionable ? undefined : rowLabel}
      className={cn(
        "flex min-h-11 items-center gap-2 px-3 py-2",
        canReceiveGuest && "flex-wrap",
        !actionable && "text-muted-foreground",
        highlighted && "bg-primary/5"
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {from.isGuest ? (
          <GuestAvatar id={from.id} name={from.name} size="xs" />
        ) : (
          <UserAvatar
            id={from.id}
            name={from.name}
            avatarUrl={from.avatarUrl}
            size="xs"
          />
        )}
        <div className="min-w-0">
          <PersonLabel name={from.name} overrideName={fromLabel} nameClassName="text-sm" />
          {fromStatus && <span className="block text-xs text-muted-foreground">{fromStatus}</span>}
        </div>
        <ArrowRight
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        {to.isGuest ? (
          <GuestAvatar id={to.id} name={to.name} size="xs" />
        ) : to.isDeparted && (
          <UserAvatar id={to.id} name={to.name} avatarUrl={to.avatarUrl} size="xs" />
        )}
        <div className="min-w-0">
          <PersonLabel name={to.name} overrideName={toLabel} nameClassName="text-sm" />
          {toStatus && <span className="block text-xs text-muted-foreground">{toStatus}</span>}
        </div>
      </div>
      <Money cents={transfer.amountCents} size="sm" tone={amountTone} />
      {canReceiveGuest ? (
        <div className="flex w-full justify-end">
          <Button
            variant="ghost"
            size="sm"
            className="-mr-1 px-2 text-primary-text"
            aria-label={`Recebi do convidado: ${from.name}, ${formatBRL(transfer.amountCents)}`}
            onClick={() => {
              haptics.tap();
              onReceiveGuest();
            }}
          >
            Recebi do convidado
          </Button>
        </div>
      ) : actionable && (
        <Button
          variant="ghost"
          size="sm"
          className="-my-2 -mr-1 px-2 text-primary-text"
          aria-label={actionLabel}
          title={actionLabel}
          onClick={() => {
            haptics.tap();
            (iPay ? onPay : onCollect)();
          }}
        >
          {iPay ? "Pagar" : "Cobrar"}
        </Button>
      )}
      {!actionable && !departedInvolved && statusLabel !== "Outro pagamento" && (
        <span className="max-w-24 shrink-0 text-right text-xs leading-tight">
          {statusLabel}
        </span>
      )}
    </div>
  );
}

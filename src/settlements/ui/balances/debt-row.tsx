"use client";

import { ChevronRight } from "lucide-react";
import { ListRow } from "@/shared/ui/list-row";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { Chip } from "@/shared/ui/chip";
import { Money } from "@/shared/ui/money";
import { UserAvatar } from "@/people/ui/user-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import type { DebtRow } from "@/groups/domain/debts";

export interface DebtRowButtonProps {
  row: DebtRow;
  displayName?: string;
  onSelect: (row: DebtRow, anchor: HTMLButtonElement) => void;
}

function DebtRowNote({ row, action }: { row: DebtRow; action: string }) {
  if (row.counterpartyFormerGuest) return <>Saldo congelado</>;
  const chevron = <ChevronRight className="-mr-1 size-4 shrink-0" aria-hidden="true" />;
  if (row.counterpartyDeparted) {
    return <span className="inline-flex items-center gap-0.5">saiu do grupo{chevron}</span>;
  }
  if (row.counterpartyKind === "guest") {
    return <span className="inline-flex items-center gap-0.5"><Chip tone="guest">Convidado</Chip>{chevron}</span>;
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-sm leading-4 font-semibold text-primary-text">
      {action}
      {chevron}
    </span>
  );
}

export function DebtRowButton({
  row,
  displayName,
  onSelect,
}: DebtRowButtonProps) {
  const name = displayName ?? row.counterpartyName;
  const group = row.isDm ? "Conversa" : row.groupName;
  const owes = row.direction === "owes";
  const action = owes ? "Pagar" : "Cobrar";
  const content = (
    <ListRow
      title={name}
      subtitle={group}
      leading={
        row.counterpartyKind === "guest" ? (
          <GuestAvatar
            id={row.counterpartyId}
            name={row.counterpartyName}
            size="sm"
          />
        ) : (
          <UserAvatar
            id={row.counterpartyId}
            name={row.counterpartyName}
            avatarUrl={row.counterpartyAvatarUrl}
            size="sm"
          />
        )
      }
      amount={<Money cents={row.amountCents} size="sm" tone={owes ? "negative" : "positive"} />}
      note={<DebtRowNote row={row} action={action} />}
    />
  );

  if (row.counterpartyFormerGuest) return content;

  let ending = "";
  if (row.counterpartyDeparted) ending = ", saiu do grupo";
  else if (row.counterpartyKind === "user") ending = `, ${action}`;

  return (
    <button
      type="button"
      className="block w-full min-w-0 rounded-xl text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring motion-safe:transition-transform motion-safe:active:scale-[0.97]"
      aria-label={`${name}, ${owes ? "você deve" : "te deve"} ${formatBRL(row.amountCents)}, ${group}${ending}`}
      onClick={(event) => onSelect(row, event.currentTarget)}
    >
      {content}
    </button>
  );
}

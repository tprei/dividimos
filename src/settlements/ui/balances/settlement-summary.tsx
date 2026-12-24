import { ArrowRight } from "lucide-react";
import { guestOf } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Settlement, SettlementStatus } from "@/ledger/domain/settlement-record";
import { UserAvatar } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const STATUS_CONFIG: Record<SettlementStatus, { label: string; className: string }> = {
  confirmed: { label: "Confirmado", className: "bg-success/15 text-success-text" },
  voided: { label: "Desfeito", className: "bg-muted text-muted-foreground" },
};

interface Person {
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
}

const UNKNOWN_PERSON: Person = { name: "Participante", avatarUrl: null, isBot: false };

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function personIn(group: GroupSnapshot | undefined, kind: "user" | "guest", id: string): Person {
  if (kind === "guest") {
    const guest = group ? guestOf(group, id) : undefined;
    return guest ? { name: guest.displayName, avatarUrl: null, isBot: false } : UNKNOWN_PERSON;
  }
  return group?.members.find((member) => member.user.id === id)?.user ?? UNKNOWN_PERSON;
}

type SettlementSummaryProps = { settlement: Settlement; group: GroupSnapshot | undefined };

export function SettlementSummary({ settlement, group }: SettlementSummaryProps) {
  const payer = personIn(group, settlement.fromKind, settlement.fromId);
  const recipient = personIn(group, "user", settlement.toUserId);
  const status = STATUS_CONFIG[settlement.status];
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-center gap-2">
        <UserAvatar id={settlement.fromKind === "user" ? settlement.fromId : undefined} name={payer.name} avatarUrl={payer.avatarUrl} size="sm" isBot={payer.isBot} />
        <div className="min-w-0 flex-1">
          <p title={payer.name} className="truncate text-sm font-semibold" data-testid="settlement-detail-payer">
            {payer.name}
          </p>
          <p className="text-xs text-muted-foreground">Quem pagou</p>
        </div>
        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 text-right">
          <p title={recipient.name} className="truncate text-sm font-semibold" data-testid="settlement-detail-recipient">
            {recipient.name}
          </p>
          <p className="text-xs text-muted-foreground">Quem recebeu</p>
        </div>
        <UserAvatar
          id={settlement.toUserId}
          name={recipient.name}
          avatarUrl={recipient.avatarUrl}
          size="sm"
          isBot={recipient.isBot}
        />
      </div>
      <div className="mt-3 text-center" data-testid="settlement-detail-amount">
        <Money cents={settlement.amountCents} className="text-xl" label="Valor do pagamento" />
      </div>
      <div className="mt-2 flex flex-col items-center gap-1">
        <span
          className={cn("rounded-full px-2 py-0.5 text-xs font-medium", status.className)}
          data-testid="settlement-detail-status"
        >
          {status.label}
        </span>
        <p className="text-xs text-muted-foreground">
          Registrado em {formatDate(settlement.createdAt)}
        </p>
        {settlement.voidedAt && (
          <p className="text-xs text-muted-foreground" data-testid="settlement-detail-voided-at">
            Desfeito em {formatDate(settlement.voidedAt)}
          </p>
        )}
      </div>
    </div>
  );
}

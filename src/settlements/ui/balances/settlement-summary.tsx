import { ArrowRight } from "lucide-react";
import { personIn, type GroupPerson } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Settlement, SettlementStatus } from "@/ledger/domain/settlement-record";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const STATUS_CONFIG: Record<SettlementStatus, { label: string; className: string }> = {
  confirmed: { label: "Confirmado", className: "bg-success/15 text-success-text" },
  voided: { label: "Desfeito", className: "bg-muted text-muted-foreground" },
};

const UNKNOWN_NAME = "Participante";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function personOf(group: GroupSnapshot | undefined, id: string): GroupPerson {
  return personIn(group, id) ?? { id, name: UNKNOWN_NAME, avatarUrl: null, isBot: false, isGuest: false };
}

type SettlementSummaryProps = { settlement: Settlement; group: GroupSnapshot | undefined };

export function SettlementSummary({ settlement, group }: SettlementSummaryProps) {
  const payer = personOf(group, settlement.fromId);
  const recipient = personOf(group, settlement.toUserId);
  const status = STATUS_CONFIG[settlement.status];
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex max-w-full flex-1 basis-24 items-center gap-2">
          <GroupPersonAvatar person={payer} />
          <div className="flex-1">
            <p className="text-sm font-semibold wrap-break-word" data-testid="settlement-detail-payer">
              {payer.name}
            </p>
            <p className="text-xs text-muted-foreground">Quem pagou</p>
          </div>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </div>
        <div className="flex max-w-full flex-1 basis-24 items-center gap-2">
          <div className="flex-1 text-right">
            <p className="text-sm font-semibold wrap-break-word" data-testid="settlement-detail-recipient">
              {recipient.name}
            </p>
            <p className="text-xs text-muted-foreground">Quem recebeu</p>
          </div>
          <GroupPersonAvatar person={recipient} />
        </div>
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

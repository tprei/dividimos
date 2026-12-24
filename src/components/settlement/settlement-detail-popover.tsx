"use client";

import { ArrowRight, RefreshCw, Undo2 } from "lucide-react";
import { useCallback, useEffect } from "react";
import { Popover, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import { BrandMark } from "@/components/shared/brand-mark";
import { Money } from "@/components/shared/money";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { guestOf } from "@/lib/ledger/group-names";
import { refreshSettlement } from "@/lib/sync/ledger-settlement-read";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/app-store";
import { settlementReadKey } from "@/store/read-keys";
import type { SettlementStatus } from "@/ledger/domain/settlement-record";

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

export function SettlementDetailPopover({
  settlementId,
  groupId,
  open,
  onOpenChange,
  anchor,
  onUndo,
  busy = false,
}: {
  settlementId: string;
  groupId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: HTMLElement | null;
  onUndo?: () => void;
  busy?: boolean;
}) {
  const settlement = useAppStore((s) => s.settlementDetails[settlementId]);
  const read = useAppStore((s) => s.reads[settlementReadKey(settlementId)]);
  const group = useAppStore((s) => s.groups[groupId]);

  useEffect(() => {
    if (!open || (read !== undefined && read.status !== "idle")) return;
    void refreshSettlement(settlementId, groupId).catch(() => undefined);
  }, [open, read, settlementId, groupId]);

  const resolvePerson = useCallback(
    (kind: "user" | "guest", id: string): Person => {
      if (kind === "guest") {
        const guest = group ? guestOf(group, id) : undefined;
        return guest ? { name: guest.displayName, avatarUrl: null, isBot: false } : UNKNOWN_PERSON;
      }
      const member = group?.members.find((m) => m.user.id === id);
      if (member) {
        return { name: member.user.name, avatarUrl: member.user.avatarUrl, isBot: member.user.isBot };
      }
      return UNKNOWN_PERSON;
    },
    [group],
  );

  const retry = useCallback(() => {
    void refreshSettlement(settlementId, groupId).catch(() => undefined);
  }, [settlementId, groupId]);

  const payer = settlement ? resolvePerson(settlement.fromKind, settlement.fromId) : null;
  const recipient = settlement ? resolvePerson("user", settlement.toUserId) : null;
  const cfg = settlement ? STATUS_CONFIG[settlement.status] : null;

  const readError = read?.status === "error" ? read : null;
  const denied =
    readError !== null && (readError.code === "not_a_member" || readError.code === "settlement_not_found");
  const notFound = readError !== null && readError.code === "settlement_not_found";
  const failed = readError !== null && !denied;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} data-testid="settlement-detail-popover">
        <PopoverTitle>Pagamento</PopoverTitle>

        {settlement && payer && recipient && cfg ? (
          <div className="space-y-3">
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
                  className={cn("rounded-full px-2 py-0.5 text-xs font-medium", cfg.className)}
                  data-testid="settlement-detail-status"
                >
                  {cfg.label}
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

            {read?.status === "loading" && (
              <p
                className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
                data-testid="settlement-detail-updating"
              >
                <BrandMark state="working" className="size-4" />
                Atualizando…
              </p>
            )}
            {failed && (
              <div className="space-y-2 text-center" data-testid="settlement-detail-stale">
                <p className="text-xs text-warning-text">
                  Não deu para atualizar agora — mostrando o último valor salvo.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs"
                  onClick={retry}
                  pending={read?.status === "loading"}
                  data-testid="settlement-detail-retry"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tentar novamente
                </Button>
              </div>
            )}
            {onUndo && settlement.status === "confirmed" && (
              <Button
                variant="outline"
                pending={busy}
                pendingLabel="Desfazendo…"
                onClick={onUndo}
                className="w-full text-destructive-text"
              >
                <Undo2 aria-hidden="true" />
                Desfazer pagamento
              </Button>
            )}
          </div>
        ) : denied ? (
          <div className="space-y-1 py-4 text-center" data-testid="settlement-detail-unavailable">
            <p className="text-sm font-medium">
              {notFound ? "Pagamento não encontrado" : "Pagamento indisponível"}
            </p>
            <p className="text-xs text-muted-foreground">
              {notFound
                ? "Este registro não existe ou foi removido."
                : "Você não tem mais acesso ao grupo deste pagamento."}
            </p>
          </div>
        ) : failed ? (
          <div className="space-y-3 py-4 text-center" data-testid="settlement-detail-error">
            <p className="text-sm text-muted-foreground">Não foi possível carregar o pagamento.</p>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={retry}
              pending={read?.status === "loading"}
              data-testid="settlement-detail-retry"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Tentar novamente
            </Button>
          </div>
        ) : (
          <div
            className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"
            data-testid="settlement-detail-loading"
          >
            <BrandMark state="working" className="size-5" />
            Carregando pagamento…
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

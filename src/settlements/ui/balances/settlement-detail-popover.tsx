"use client";

import { RefreshCw, Undo2 } from "lucide-react";
import { useCallback, useEffect } from "react";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { Button } from "@/shared/ui/button";
import { loadSettlement } from "@/settlements/application/load-payment";
import { useAppStore } from "@/store/app-store";
import { settlementReadKey } from "@/store/read-keys";
import { SettlementSummary } from "./settlement-summary";
import { BrandMark } from "@/shared/ui/brand-mark";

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
    void loadSettlement(settlementId, groupId).catch(() => undefined);
  }, [open, read, settlementId, groupId]);

  const retry = useCallback(() => {
    void loadSettlement(settlementId, groupId).catch(() => undefined);
  }, [settlementId, groupId]);

  const readError = read?.status === "error" ? read : null;
  const denied =
    readError !== null && (readError.code === "not_a_member" || readError.code === "settlement_not_found");
  const notFound = readError !== null && readError.code === "settlement_not_found";
  const failed = readError !== null && !denied;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} data-testid="settlement-detail-popover">
        <PopoverTitle>Pagamento</PopoverTitle>

        {settlement ? (
          <div className="space-y-3">
            <SettlementSummary settlement={settlement} group={group} />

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

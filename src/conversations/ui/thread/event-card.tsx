"use client";

import { ArrowRight, Check } from "lucide-react";
import { useState } from "react";
import { CardTime, EventExpenseCard } from "@/conversations/ui/thread/event-expense-card";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { describeEvent, settlementPayerOf } from "@/conversations/domain/event-copy";
import { isSettlementParty } from "@/settlements/domain/settlement-policy";
import { payloadNumber, payloadString } from "@/conversations/domain/event-payload";
import { cn } from "@/shared/ui/cn";
import { SettlementDetailPopover } from "@/settlements/ui/balances/settlement-detail-popover";
import { VoidSettlementDialog } from "@/settlements/ui/balances/void-settlement-dialog";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { useEventUndo } from "@/conversations/ui/thread/use-event-undo";
import type { GroupEvent } from "@/conversations/domain/message";
import type { Settlement, SettlementStatus } from "@/ledger/domain/settlement-record";

const EXPENSE_KINDS: Record<string, true> = {
  expense_created: true,
  expense_edited: true,
  expense_deleted: true,
  expense_restored: true,
};

const SETTLEMENT_KINDS: Record<string, true> = {
  settlement_recorded: true,
  settlement_voided: true,
};

const STATUS_CONFIG: Record<SettlementStatus, { label: string; className: string }> = {
  confirmed: { label: "Confirmado", className: "text-success-text" },
  voided: { label: "Desfeito", className: "text-muted-foreground" },
};

interface EventCardProps {
  event: GroupEvent;
  groupId: string;
  meId: string;
  settlement: Settlement | null;
  latestStatus: SettlementStatus | null;
  nameOf: (userId: string) => string;
  myShareCents?: number;
}

export function EventCard({ event, groupId, meId, settlement, latestStatus, nameOf, myShareCents }: EventCardProps) {
  const { busy, confirmOpen, setConfirmOpen, handleVoid } = useEventUndo({
    groupId,
    settlementId: settlement?.id ?? event.settlementId ?? null,
  });
  const [detailOpen, setDetailOpen] = useState(false);
  const [settlementAnchor, setSettlementAnchor] = useState<HTMLElement | null>(null);
  const [preferences, updatePreferences] = useConfirmationPreferences(meId);
  const actorName = event.actor?.name ?? (event.actorId ? nameOf(event.actorId) : "");
  const copy = describeEvent(event, {
    actorName,
    nameOf,
    expenseTitle: event.expenseTitle,
    viewerId: meId,
  });

  if (!(event.kind in EXPENSE_KINDS) && !(event.kind in SETTLEMENT_KINDS)) {
    return (
      <div className="flex min-h-6 items-baseline gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground" data-testid="event-sentence">
          {copy}
        </p>
        <CardTime at={event.createdAt} />
      </div>
    );
  }

  if (event.kind in EXPENSE_KINDS) {
    return (
      <EventExpenseCard event={event} actorName={actorName} copy={copy} myShareCents={myShareCents} />
    );
  }

  const status: SettlementStatus =
    settlement?.status ??
    latestStatus ??
    (event.kind === "settlement_voided" ? "voided" : "confirmed");
  const cfg = STATUS_CONFIG[status];
  const settlementId = settlement?.id ?? event.settlementId ?? null;
  const toUserId =
    settlement?.toUserId ??
    payloadString(event.payload, "toUserId") ??
    event.subjectUserId ??
    null;
  const payer = settlement
    ? { kind: settlement.fromKind, id: settlement.fromId }
    : settlementPayerOf(event);
  const amountCents =
    settlement?.amountCents ?? payloadNumber(event.payload, "amountCents") ?? 0;

  const canUndo = settlementId !== null && status === "confirmed" && isSettlementParty(meId, payer, toUserId);


  return (
    <div className="relative">
      <div
        className="rounded-panel border border-success/30 bg-success/5 px-3 py-2"
        data-testid="event-settlement-card"
      >
        <div className="flex items-center gap-2">
          <p className="flex min-w-0 flex-1 items-center gap-1 text-sm font-semibold">
            {payer && toUserId ? (
              <>
                <span className="truncate">{nameOf(payer.id)}</span>
                <ArrowRight aria-label="para" className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{nameOf(toUserId)}</span>
              </>
            ) : (
              <span className="truncate">{copy}</span>
            )}
          </p>
          <Money
            cents={amountCents}
            size="sm"
            className={cn(status === "voided" && "text-muted-foreground line-through")}
          />
        </div>
        <div className="mt-0.5 flex items-center gap-1">
          <span className={cn("flex items-center gap-1 text-xs font-semibold", cfg.className)}>
            {status === "confirmed" && <Check aria-hidden="true" className="size-3.5" />}
            {cfg.label}
          </span>
          {canUndo && (
            <Button
              size="sm"
              variant="link"
              className="-my-2 px-2 text-xs"
              onClick={(e) => {
                setSettlementAnchor(e.currentTarget);
                if (preferences.confirmVoidSettlement) setConfirmOpen(true);
                else void handleVoid();
              }}
              pending={busy}
              pendingLabel="Desfazendo…"
              data-testid="event-undo-settlement"
            >
              Desfazer
            </Button>
          )}
          {settlementId !== null && (
            <Button
              size="sm"
              variant="link"
              className="-my-2 px-2 text-xs"
              onClick={(e) => { setSettlementAnchor(e.currentTarget); setDetailOpen(true); }}
              data-testid="event-view-settlement"
            >
              Detalhes
            </Button>
          )}
          <span className="ml-auto">
            <CardTime at={event.createdAt} />
          </span>
        </div>
      </div>
      {canUndo && (
        <VoidSettlementDialog
          open={confirmOpen && canUndo}
          anchor={settlementAnchor}
          amountCents={amountCents}
          payerName={payer ? nameOf(payer.id) : "Alguém"}
          recipientName={toUserId ? nameOf(toUserId) : "Alguém"}
          busy={busy}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => {
            void handleVoid();
          }}
          onSkipFutureConfirmations={() => updatePreferences({ confirmVoidSettlement: false })}
        />
      )}
      {settlementId !== null && (
        <SettlementDetailPopover
          settlementId={settlementId}
          groupId={groupId}
          open={detailOpen}
          onOpenChange={setDetailOpen}
          anchor={settlementAnchor}
          busy={busy}
          onUndo={canUndo ? () => {
            setDetailOpen(false);
            if (preferences.confirmVoidSettlement) setConfirmOpen(true);
            else void handleVoid();
          } : undefined}
        />
      )}
    </div>
  );
}

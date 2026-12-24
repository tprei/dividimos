"use client";

import Link from "next/link";
import { ArrowRight, Check, ReceiptText } from "lucide-react";
import { useState } from "react";
import toast from "react-hot-toast";
import { formatChatTime } from "@/conversations/ui/thread/chat-rail-row";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { describeEvent, settlementPayerOf } from "@/conversations/domain/event-copy";
import { voidSettlement } from "@/settlements/application/save-payment";
import { createWriteSlot, newVoidIntent, type VoidIntent } from "@/ledger/application/write-intent";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";
import { cn } from "@/shared/ui/cn";
import { SettlementDetailPopover } from "@/settlements/ui/balances/settlement-detail-popover";
import { VoidSettlementDialog } from "@/settlements/ui/balances/void-settlement-dialog";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { haptics } from "@/shared/device/haptics";
import type { GroupEvent } from "@/conversations/domain/message";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { SettlementStatus } from "@/ledger/domain/settlement-record";

const EXPENSE_VERBS: Record<string, string> = {
  expense_created: "adicionou",
  expense_deleted: "apagou",
  expense_restored: "restaurou",
};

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

function CardTime({ at }: { at: string }) {
  return (
    <time dateTime={at} className="shrink-0 text-2xs leading-4 tabular-nums text-muted-foreground">
      {formatChatTime(at)}
    </time>
  );
}

function payloadNumber(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function payloadString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function eventTotalCents(event: GroupEvent): number | null {
  if (event.kind === "expense_created") {
    return payloadNumber(event.payload, "totalCents");
  }
  if (event.kind === "expense_edited") {
    const change = event.payload.totalCents;
    return Array.isArray(change) && typeof change[1] === "number" ? change[1] : null;
  }
  return null;
}

function eventTitle(event: GroupEvent): string {
  if (event.kind === "expense_edited") {
    const change = event.payload.title;
    if (Array.isArray(change) && typeof change[1] === "string" && change[1].length > 0) {
      return change[1];
    }
  }
  const fromPayload = payloadString(event.payload, "title");
  if (fromPayload) return fromPayload;
  return event.expenseTitle ?? "Conta";
}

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
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [voidSlot] = useState(() => createWriteSlot<VoidIntent>());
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
    const totalCents = eventTotalCents(event);
    const deleted = event.kind === "expense_deleted";
    const verb = EXPENSE_VERBS[event.kind];
    const meta = verb && actorName ? `${actorName} ${verb}` : copy;
    const title = eventTitle(event);
    const card = (
      <div
        className={cn(
          "rounded-panel border border-dashed border-border bg-card px-3 py-2 transition-colors",
          !deleted && "hover:bg-muted/40",
        )}
        data-testid="event-expense-card"
      >
        <div className="flex items-center gap-2">
          <ReceiptText aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
          <p
            title={title}
            className={cn(
              "min-w-0 flex-1 truncate text-sm font-semibold",
              deleted && "text-muted-foreground line-through",
            )}
          >
            {title}
          </p>
          {totalCents !== null && <Money cents={totalCents} size="sm" />}
        </div>
        <div className="mt-0.5 flex items-baseline gap-2 pl-6">
          <p title={meta} className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {meta}
          </p>
          {myShareCents !== undefined && (
            <span className="shrink-0 text-xs text-muted-foreground">
              Sua parte <Money cents={myShareCents} size="sm" className="text-xs text-foreground" />
            </span>
          )}
          <CardTime at={event.createdAt} />
        </div>
      </div>
    );

    return event.expenseId && !deleted ? (
      <Link
        href={`/app/bill/${event.expenseId}`}
        className="block rounded-panel outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {card}
      </Link>
    ) : (
      card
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

  const isParty = toUserId === meId || (payer?.kind === "user" && payer.id === meId);
  const canUndo = settlementId !== null && status === "confirmed" && isParty;


  const handleVoid = async () => {
    if (!settlementId || busy) return;
    setBusy(true);
    try {
      await voidSlot.run(
        `settlement:${settlementId}`,
        () => newVoidIntent({ groupId, settlementId }),
        voidSettlement,
      );
      toast.success("Pagamento desfeito");
      haptics.success();
      setConfirmOpen(false);
    } catch (error) {
      toast.error(ledgerErrorMessage(error));
      haptics.error();
    } finally {
      setBusy(false);
    }
  };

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

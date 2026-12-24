"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { describeEvent, settlementPayerOf } from "@/conversations/domain/event-copy";
import type { GroupEvent } from "@/conversations/domain/message";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { getGroupName, makeNameOf } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isSettlementParty } from "@/settlements/domain/settlement-policy";
import { SettlementDetailPopover } from "@/settlements/ui/balances/settlement-detail-popover";
import { useVoidSettlement } from "@/settlements/ui/balances/use-void-settlement";
import { VoidSettlementDialog } from "@/settlements/ui/balances/void-settlement-dialog";
import { haptics } from "@/shared/device/haptics";
import { ActivityRowCard } from "./activity-row-card";

interface ActivityRowProps {
  event: GroupEvent;
  groups: Record<string, GroupSnapshot>;
  meId: string | undefined;
  actorLabel?: string;
}

export function ActivityRow({ event, groups, meId, actorLabel }: ActivityRowProps) {
  const { groupId, settlementId } = event;
  const { busy, confirmOpen, setConfirmOpen, undo } = useVoidSettlement({ groupId, settlementId });
  const [detailOpen, setDetailOpen] = useState(false);
  const [settlementAnchor, setSettlementAnchor] = useState<HTMLElement | null>(null);
  const [preferences, updatePreferences] = useConfirmationPreferences(meId ?? "");
  const nameOf = useMemo(() => makeNameOf(groupId, groups, meId), [groupId, groups, meId]);

  const actorName = actorLabel ?? event.actor?.name ?? (event.actorId ? nameOf(event.actorId) : "Alguém");
  const sentence = describeEvent(event, {
    actorName,
    nameOf,
    expenseTitle: event.expenseTitle,
    viewerId: meId ?? "",
  });
  const payer = settlementPayerOf(event);
  const toUserId = typeof event.payload?.toUserId === "string" ? event.payload.toUserId : null;
  const amountCents = typeof event.payload?.amountCents === "number" ? event.payload.amountCents : 0;
  const canUndo =
    event.kind === "settlement_recorded" &&
    isSettlementParty(meId, payer, toUserId) &&
    (groups[groupId]?.settlements.some((settlement) => settlement.id === settlementId) ?? false);

  function requestUndo() {
    if (preferences.confirmVoidSettlement) setConfirmOpen(true);
    else void undo();
  }

  function viewPayment(anchor: HTMLElement) {
    setSettlementAnchor(anchor);
    setDetailOpen(true);
  }

  return (
    <div className="relative rounded-xl px-3 py-2 transition-colors hover:bg-accent/40 focus-within:bg-accent/40">
      <Link
        href={event.expenseId ? `/app/bill/${event.expenseId}` : `/app/groups/${groupId}`}
        aria-label={sentence}
        onClick={(e) => {
          haptics.tap();
          if (settlementId) {
            e.preventDefault();
            viewPayment(e.currentTarget);
          }
        }}
        className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
      />
      <div className="pointer-events-none relative [&_button]:pointer-events-auto">
        <ActivityRowCard
          event={event}
          actorName={actorName}
          sentence={sentence}
          groupLabel={getGroupName(groupId, groups, meId)}
          isUndoing={busy}
          onViewPayment={viewPayment}
          onUndo={
            canUndo
              ? (anchor) => {
                  setSettlementAnchor(anchor);
                  requestUndo();
                }
              : undefined
          }
        />
      </div>
      {canUndo && (
        <VoidSettlementDialog
          open={confirmOpen}
          anchor={settlementAnchor}
          amountCents={amountCents}
          payerName={payer ? nameOf(payer.id) : "Alguém"}
          recipientName={toUserId ? nameOf(toUserId) : "Alguém"}
          busy={busy}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => void undo()}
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
          onUndo={
            canUndo
              ? () => {
                  setDetailOpen(false);
                  requestUndo();
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

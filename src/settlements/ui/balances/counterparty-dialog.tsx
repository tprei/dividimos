"use client";

import { UserPlus } from "lucide-react";
import Link from "next/link";
import { haptics } from "@/shared/device/haptics";
import { Chip } from "@/shared/ui/chip";
import { GuestInviteDialog } from "@/expenses/ui/detail/guest-invite-dialog";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
} from "@/shared/ui/popover";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { selectGuestReceiptCents } from "@/settlements/application/amount-owed";
import { useAppStore } from "@/store/app-store";
import type { DebtRow } from "@/groups/domain/debts";
import { isAcceptedMember } from "@/groups/domain/membership";
import { CounterpartyActions, type NudgeState } from "./counterparty-actions";
import { useGuestInvite } from "./use-guest-invite";

export interface CounterpartyDialogProps {
  row: DebtRow;
  displayName?: string;
  meId: string;
  open: boolean;
  /** Row button the surface is anchored to. */
  anchor: HTMLElement | null;
  onClose: () => void;
  onPay: (row: DebtRow) => void;
  onCollect: (row: DebtRow) => void;
  onReceiveGuest: () => void;
  onNudge: (row: DebtRow) => void;
  /** Reminder lifecycle for this counterparty, owned by the dashboard. */
  nudgeState: NudgeState;
}

export function CounterpartyDialog({
  row,
  displayName,
  meId,
  open,
  anchor,
  onClose,
  onPay,
  onCollect,
  onReceiveGuest,
  onNudge,
  nudgeState,
}: CounterpartyDialogProps) {
  const snapshot = useAppStore((s) => s.groups[row.groupId]);
  const guestExpense =
    row.counterpartyKind === "guest"
      ? snapshot?.guests.find((guest) => guest.id === row.counterpartyId) ??
        null
      : null;
  const frozenGuest = row.counterpartyKind === "guest" &&
    (row.counterpartyFormerGuest || snapshot?.formerGuests.some((guest) => guest.id === row.counterpartyId));
  const canReceiveGuest = Boolean(guestExpense) && !frozenGuest &&
    row.direction === "owed" &&
    isAcceptedMember(snapshot?.members, meId);
  const guestReceivable = useAppStore((s) => Boolean(canReceiveGuest)
    && selectGuestReceiptCents(s, row.groupId, row.counterpartyId, meId) > 0);
  const { inviteTarget, inviting, openInvite, closeInvite } = useGuestInvite(
    row.counterpartyId,
    guestExpense?.expenseId ?? null,
  );

  const group = row.isDm ? "Conversa" : row.groupName;
  const direction = row.direction === "owes" ? "Você deve" : "A receber";
  const isUserCounterparty =
    row.counterpartyKind === "user" && row.counterpartyId !== meId && !row.counterpartyDeparted;

  return (
    <>
      <Popover
        open={open && inviteTarget === null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
      >
        <PopoverContent
          anchor={anchor}
          side="top"
          align="center"
          className="gap-2"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <PopoverTitle
                title={displayName ?? row.counterpartyName}
                className="min-w-0 break-words"
              >
                {displayName ?? row.counterpartyName}
              </PopoverTitle>
              {row.counterpartyKind === "guest" && (
                <Chip tone="guest">Convidado</Chip>
              )}
            </div>
            <PopoverDescription title={group} className="truncate">
              {group}
            </PopoverDescription>
            {row.counterpartyDeparted && <p className="text-sm text-muted-foreground">saiu do grupo</p>}
            {frozenGuest && <p className="text-sm text-muted-foreground">Saldo congelado</p>}
            <div className="mt-3 flex items-baseline justify-between gap-3">
              <span className="text-sm text-muted-foreground">{direction}</span>
              <Money
                cents={row.amountCents}
                size="lg"
                tone={row.direction === "owes" ? "negative" : "positive"}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            {row.counterpartyDeparted && (
              <Link
                href={`/app/groups/${row.groupId}`}
                onClick={onClose}
                className={buttonVariants({ variant: "outline", className: "min-h-11 w-full" })}
              >
                Ver grupo
              </Link>
            )}
            {guestReceivable && (
              <Button
                className="w-full"
                type="button"
                onClick={() => {
                  haptics.tap();
                  onClose();
                  onReceiveGuest();
                }}
              >
                Recebi do convidado
              </Button>
            )}
            {guestExpense && !frozenGuest && (
              <Button
                variant="outline"
                className="w-full"
                type="button"
                pending={inviting}
                pendingLabel="Convidando…"
                onClick={() => void openInvite()}
              >
                <UserPlus className="size-4" aria-hidden="true" />
                Convidar
              </Button>
            )}
            {isUserCounterparty && (
              <CounterpartyActions
                row={row}
                nudgeState={nudgeState}
                onClose={onClose}
                onPay={onPay}
                onCollect={onCollect}
                onNudge={onNudge}
              />
            )}
          </div>
        </PopoverContent>
      </Popover>
      {inviteTarget && (
        <GuestInviteDialog
          open
          onOpenChange={(isOpen) => {
            if (!isOpen) closeInvite();
          }}
          guest={inviteTarget.guest}
          shareCents={inviteTarget.shareCents}
          expenseTitle={inviteTarget.expenseTitle}
          expenseId={inviteTarget.expenseId}
          billVersionNo={inviteTarget.billVersionNo}
          groupId={row.groupId}
        />
      )}
    </>
  );
}

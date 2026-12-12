"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Bell, Check, Loader2, QrCode, UserPlus } from "lucide-react";
import Link from "next/link";
import { haptics } from "@/hooks/use-haptics";
import { Chip } from "@/components/ui/chip";
import { GuestInviteDialog } from "@/components/expense/guest-invite-dialog";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
} from "@/components/ui/popover";
import { Button, buttonVariants } from "@/components/ui/button";
import { Money } from "@/components/shared/money";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { refreshExpense } from "@/lib/sync/refresh";
import { selectGuestReceiptCents } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";
import type { DebtRow } from "@/lib/ledger/debt-rows";
import type { GuestParticipant } from "@/types/ledger";

interface GuestInviteTarget {
  guest: GuestParticipant;
  shareCents: number;
  expenseTitle: string;
  expenseId: string;
}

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
  nudgeState: "idle" | "sending" | "sent";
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
    snapshot?.members.some((member) => member.userId === meId && member.status === "accepted");
  const guestReceivable = useAppStore((s) => Boolean(canReceiveGuest)
    && selectGuestReceiptCents(s, row.groupId, row.counterpartyId, meId) > 0);
  const [inviteTarget, setInviteTarget] = useState<GuestInviteTarget | null>(
    null
  );
  const [inviting, setInviting] = useState(false);

  const group = row.isDm ? "Conversa" : row.groupName;
  const direction = row.direction === "owes" ? "Você deve" : "A receber";
  const isUserCounterparty =
    row.counterpartyKind === "user" && row.counterpartyId !== meId && !row.counterpartyDeparted;

  async function handleInvite() {
    if (!guestExpense || inviting) return;
    setInviting(true);
    try {
      await refreshExpense(guestExpense.expenseId);
      const detail =
        useAppStore.getState().expenseDetails[guestExpense.expenseId];
      const participant = detail?.participants.find(
        (p) => p.kind === "guest" && p.guest?.id === row.counterpartyId
      );
      if (!detail || !participant?.guest) {
        toast.error("Não foi possível abrir o convite");
        return;
      }
      setInviteTarget({
        guest: participant.guest,
        shareCents: participant.shareCents,
        expenseTitle: detail.current.title,
        expenseId: guestExpense.expenseId,
      });
    } catch (error) {
      toast.error(ledgerErrorMessage(error));
    } finally {
      setInviting(false);
    }
  }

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
                className="min-h-11 w-full"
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
                className="min-h-11 w-full"
                type="button"
                disabled={inviting}
                onClick={() => void handleInvite()}
              >
                <UserPlus className="size-4" aria-hidden="true" />
                Convidar
              </Button>
            )}
            {isUserCounterparty && (
                  <>
                    {row.direction === "owes" ? (
                      <Button
                        className="min-h-11 w-full"
                        type="button"
                        onClick={() => {
                          onClose();
                          onPay(row);
                        }}
                      >
                        <QrCode className="size-4" aria-hidden="true" />
                        Pagar via Pix
                      </Button>
                    ) : (
                      <>
                        <Button
                          className="min-h-11 w-full"
                          type="button"
                          onClick={() => {
                            onClose();
                            onCollect(row);
                          }}
                        >
                          <QrCode className="size-4" aria-hidden="true" />
                          Cobrar via Pix
                        </Button>
                        <Button
                          variant="outline"
                          className="min-h-11 w-full"
                          type="button"
                          disabled={nudgeState !== "idle"}
                          aria-busy={nudgeState === "sending"}
                          onClick={() => onNudge(row)}
                        >
                          {nudgeState === "sending" ? (
                            <Loader2
                              className="size-4 animate-spin"
                              aria-hidden="true"
                            />
                          ) : nudgeState === "sent" ? (
                            <Check
                              className="size-4 text-success"
                              aria-hidden="true"
                            />
                          ) : (
                            <Bell className="size-4" aria-hidden="true" />
                          )}
                          {nudgeState === "sending"
                            ? "Enviando…"
                            : nudgeState === "sent"
                            ? "Lembrete enviado"
                            : "Lembrar"}
                        </Button>
                      </>
                    )}
                    <Link
                      href={`/app/conversations/${row.counterpartyId}`}
                      onClick={onClose}
                      className={buttonVariants({
                        variant: "outline",
                        className: "min-h-11 w-full",
                      })}
                    >
                      Abrir conversa
                    </Link>
                  </>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {inviteTarget && (
        <GuestInviteDialog
          open
          onOpenChange={(isOpen) => {
            if (!isOpen) setInviteTarget(null);
          }}
          guest={inviteTarget.guest}
          shareCents={inviteTarget.shareCents}
          expenseTitle={inviteTarget.expenseTitle}
          expenseId={inviteTarget.expenseId}
          groupId={row.groupId}
        />
      )}
    </>
  );
}

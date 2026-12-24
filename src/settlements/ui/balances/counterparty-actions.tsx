"use client";

import { Bell, QrCode } from "lucide-react";
import Link from "next/link";
import type { DebtRow } from "@/groups/domain/debts";
import { Button, buttonVariants } from "@/shared/ui/button";

export type NudgeState = "idle" | "sending" | "sent";

type CounterpartyActionsProps = {
  row: DebtRow;
  nudgeState: NudgeState;
  onClose: () => void;
  onPay: (row: DebtRow) => void;
  onCollect: (row: DebtRow) => void;
  onNudge: (row: DebtRow) => void;
};

/** What to do about a debt with someone who has an account. */
export function CounterpartyActions({ row, nudgeState, onClose, onPay, onCollect, onNudge }: CounterpartyActionsProps) {
  return (
    <>
      {row.direction === "owes" ? (
        <Button
          className="w-full"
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
            className="w-full"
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
            className="w-full"
            type="button"
            pending={nudgeState === "sending"}
            pendingLabel="Enviando…"
            done={nudgeState === "sent"}
            doneLabel="Lembrete enviado"
            onClick={() => onNudge(row)}
          >
            <Bell className="size-4" aria-hidden="true" />
            Lembrar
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
  );
}

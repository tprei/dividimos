"use client";

import { ChevronRight } from "lucide-react";
import { useState, type JSX } from "react";
import { netDebtCents, type DebtRow } from "@/groups/domain/debts";
import { displayNames } from "@/people/domain/display-name";
import { UserAvatar } from "@/people/ui/user-avatar";
import { countedForBill } from "@/settlements/domain/bill-payment";
import { pairDirection, type PaymentMode } from "@/settlements/domain/payment-pair";
import { PixDebtDialog } from "@/settlements/ui/pay/pix-debt-dialog";
import { haptics } from "@/shared/device/haptics";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { useAppStore } from "@/store/app-store";

export interface DebtPayment {
  available: boolean;
  /** Goes straight to the only debt, or asks which one beside the button. */
  start: (anchor: HTMLElement) => void;
  surfaces: JSX.Element;
}

export interface DebtPaymentInput {
  meId: string;
  debts: readonly DebtRow[];
  /** The balances are known. Without them no payment can start, but one already open stays. */
  ready: boolean;
  /** What tells several debts apart: the group they are in, or the person they are with. */
  by: "group" | "person";
  /** Asks which one, when there are several. */
  title: string;
  /** The bill being paid, and what it still asks between the viewer and that person. */
  bill?: { expenseId: string; leftCents: (counterpartyId: string) => number };
  /** The bill on screen is not the ledger's current version of it: an open dialog waits. */
  billOutdated?: boolean;
}

interface OpenDebt {
  debt: DebtRow;
  mode: PaymentMode;
}

const openingOf = (debt: DebtRow): OpenDebt => ({ debt, mode: debt.direction === "owes" ? "pay" : "collect" });

/** Debts Pix can settle: the other side is a person still in the group. */
export function payableDebts(debts: readonly DebtRow[]): DebtRow[] {
  return debts.filter((debt) => debt.counterpartyKind === "user" && !debt.counterpartyDeparted);
}

export function useDebtPayment({ meId, debts, ready, by, title, bill, billOutdated }: DebtPaymentInput): DebtPayment {
  // Frozen at open: the dialog follows the live amount itself, and a balance that clears mid-flight must not turn the payment around.
  const [paying, setPaying] = useState<OpenDebt | null>(null);
  const payments = useAppStore((state) => (paying === null ? undefined : state.groups[paying.debt.groupId]?.payments));
  const [choosing, setChoosing] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (choosing && !ready) setChoosing(false);
  const open = payableDebts(debts);
  const leading = netDebtCents(open) < 0 ? "owes" : "owed";
  const payable = open.sort((a, b) => Number(b.direction === leading) - Number(a.direction === leading));
  const names = displayNames(
    payable.map((debt) => ({ id: debt.counterpartyId, name: debt.counterpartyName, handle: debt.counterpartyHandle })),
    { style: "full" },
  );

  const billScope = ({ debt, mode }: OpenDebt, { expenseId, leftCents }: NonNullable<DebtPaymentInput["bill"]>) => {
    const { fromId, toId } = pairDirection(mode, meId, debt.counterpartyId);
    return {
      expenseId,
      cents: ready ? leftCents(debt.counterpartyId) : debt.amountCents,
      counted: countedForBill(payments, expenseId, fromId, toId),
    };
  };

  return {
    available: ready && payable.length > 0,
    start: (element) => {
      haptics.tap();
      if (payable.length === 1) {
        setPaying(openingOf(payable[0]));
        return;
      }
      setAnchor(element);
      setChoosing(true);
    },
    surfaces: (
      <>
        <Popover open={choosing} onOpenChange={setChoosing}>
          <PopoverContent anchor={anchor} align="end" className="gap-1 p-1.5">
            <PopoverTitle className="px-3 pt-2 break-words">{title}</PopoverTitle>
            <div>
              {payable.map((debt) => {
                const owes = debt.direction === "owes";
                const person = by === "person";
                const groupName = debt.isDm ? "Conversa" : debt.groupName;
                return (
                  <ListRow
                    key={`${debt.groupId}:${debt.counterpartyId}:${debt.direction}`}
                    className="rounded-xl"
                    leading={
                      person && (
                        <UserAvatar
                          id={debt.counterpartyId}
                          name={debt.counterpartyName}
                          avatarUrl={debt.counterpartyAvatarUrl}
                          size="sm"
                        />
                      )
                    }
                    title={person ? (names.get(debt.counterpartyId) ?? debt.counterpartyName) : groupName}
                    subtitle={owes ? "você deve" : "te deve"}
                    amount={<Money cents={debt.amountCents} size="sm" tone={owes ? "negative" : "positive"} />}
                    note={
                      <span className="inline-flex items-center gap-0.5 text-sm leading-4 font-semibold text-primary-text">
                        {owes ? "Pagar" : "Cobrar"}
                        <ChevronRight className="-mr-1 size-4 shrink-0" aria-hidden="true" />
                      </span>
                    }
                    onClick={() => {
                      setChoosing(false);
                      anchor?.focus();
                      setPaying(openingOf(debt));
                    }}
                  />
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
        {paying && (
          <PixDebtDialog
            debt={paying.debt}
            mode={paying.mode}
            meId={meId}
            bill={bill === undefined ? undefined : billScope(paying, bill)}
            held={billOutdated}
            counterpartyName={paying.debt.counterpartyName.trim() || `@${paying.debt.counterpartyHandle}`}
            onClose={() => setPaying(null)}
          />
        )}
      </>
    ),
  };
}

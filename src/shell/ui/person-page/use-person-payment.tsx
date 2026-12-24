"use client";

import { ChevronRight } from "lucide-react";
import { useState, type JSX } from "react";
import type { DebtRow } from "@/groups/domain/debts";
import { PixDebtDialog } from "@/settlements/ui/pay/pix-debt-dialog";
import { haptics } from "@/shared/device/haptics";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";

export interface PersonPayment {
  available: boolean;
  start: (anchor: HTMLElement) => void;
  surfaces: JSX.Element;
}

export interface PersonPaymentInput {
  meId: string;
  personName: string;
  firstName: string;
  debts: readonly DebtRow[];
}

interface OpenDebt {
  debt: DebtRow;
  mode: "pay" | "collect";
}

const openingOf = (debt: DebtRow): OpenDebt => ({ debt, mode: debt.direction === "owes" ? "pay" : "collect" });

export function usePersonPayment({ meId, personName, firstName, debts }: PersonPaymentInput): PersonPayment {
  const [paying, setPaying] = useState<OpenDebt | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const netCents = debts.reduce((sum, debt) => sum + (debt.direction === "owed" ? debt.amountCents : -debt.amountCents), 0);
  const leading = netCents < 0 ? "owes" : "owed";
  const payable = debts
    .filter((debt) => !debt.counterpartyDeparted)
    .sort((a, b) => Number(b.direction === leading) - Number(a.direction === leading));

  return {
    available: payable.length > 0,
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
            <PopoverTitle className="px-3 pt-2 break-words">Acertar com {firstName}</PopoverTitle>
            <div>
              {payable.map((debt) => {
                const owes = debt.direction === "owes";
                return (
                  <ListRow
                    key={`${debt.groupId}:${debt.direction}`}
                    className="rounded-xl"
                    title={debt.isDm ? "Conversa" : debt.groupName}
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
            counterpartyName={personName}
            onClose={() => setPaying(null)}
          />
        )}
      </>
    ),
  };
}

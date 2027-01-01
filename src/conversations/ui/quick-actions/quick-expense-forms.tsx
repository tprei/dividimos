"use client";

import { AnimatePresence } from "framer-motion";
import { HandCoins, ReceiptText } from "lucide-react";
import type { ComposerMenuItem } from "@/conversations/ui/composer/composer-menu";
import { QuickChargeSheet } from "@/conversations/ui/quick-actions/quick-charge-sheet";
import { QuickSplitSheet } from "@/conversations/ui/quick-actions/quick-split-sheet";
import type { QuickExpenses } from "@/conversations/ui/quick-actions/use-quick-expenses";

/** The ways into the forms, for the composer's plus. */
export function quickExpenseItems({ startCharge, startSplit }: QuickExpenses): ComposerMenuItem[] {
  return [
    { label: "Dividir conta", icon: ReceiptText, onSelect: startSplit },
    { label: "Nova cobrança", icon: HandCoins, onSelect: startCharge },
  ];
}

export function QuickExpenseForms({ quick }: { quick: QuickExpenses }) {
  const {
    me,
    others: [first, ...rest],
    company,
    scope,
    charge,
    split,
    chargeAnchor,
  } = quick;
  if (!first) return null;
  return (
    <>
      <AnimatePresence>
        {charge.open && (
          <QuickChargeSheet
            key={scope}
            people={[first, ...rest]}
            currentUserHandle={me.handle}
            onConfirm={quick.confirmCharge}
            onEdit={quick.editCharge}
            onDismiss={() => {
              if (charge.status !== "confirming") charge.close();
            }}
            onLeavePending={charge.close}
            status={charge.status}
            errorMessage={charge.errorMessage}
            frozen={charge.frozen}
            anchor={chargeAnchor}
          />
        )}
      </AnimatePresence>
      {split.open && (
        <QuickSplitSheet
          key={`split:${scope}`}
          viewerId={me.id}
          people={company.participants}
          guests={company.guests}
          includedIds={company.includedIds}
          onClose={split.close}
          onConfirm={quick.confirmSplit}
          status={split.status}
          errorMessage={split.errorMessage}
          frozen={split.frozen}
        />
      )}
    </>
  );
}

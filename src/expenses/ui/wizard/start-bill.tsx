"use client";

import { useShallow } from "zustand/react/shallow";
import { useDraftStore } from "@/expenses/application/draft-store";
import { itemsTotalCents, serviceFeeCentsOf } from "@/expenses/domain/expense-total";
import { StartShortcuts } from "@/expenses/ui/wizard/start-shortcuts";
import { TypeSwitch } from "@/expenses/ui/wizard/type-switch";
import { useItemizedInputs } from "@/expenses/ui/wizard/use-itemized-inputs";
import { WhatEditor } from "@/expenses/ui/wizard/what-editor";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import { Button } from "@/shared/ui/button";
import { SectionCard } from "@/shared/ui/section-card";

export interface FirstAnswer {
  title: string;
  occurredOn: string;
  amountCents: number;
  unreadAmount?: string;
}

export interface StartBillProps {
  answer: FirstAnswer;
  onChange: (change: Partial<FirstAnswer>) => void;
  /** The bill is a list of items, kept in the draft. */
  itemized: boolean;
  onSwitchType: (type: ExpenseType) => void;
  onDone: () => void;
  onScanReceipt: () => void;
  onVoiceExpense: () => void;
}

/** The first screen: what it was and how much, or another way to say it. */
export function StartBill({
  answer,
  onChange,
  itemized,
  onSwitchType,
  onDone,
  onScanReceipt,
  onVoiceExpense,
}: StartBillProps) {
  const store = useDraftStore(
    useShallow((state) => ({
      expense: state.expense,
      items: state.items,
      addItem: state.addItem,
      updateItem: state.updateItem,
      removeItem: state.removeItem,
      updateExpense: state.updateExpense,
      grandTotal: state.getGrandTotal(),
    })),
  );
  const inputs = useItemizedInputs(store);
  const totalCents = itemized ? store.grandTotal : answer.amountCents;
  const answered = itemized ? inputs.valid : answer.unreadAmount === undefined;
  const ready = answer.title.trim() !== "" && totalCents > 0 && answered;

  return (
    <div className="space-y-3">
      <h2 tabIndex={-1} data-question className="sr-only">
        O que foi e quanto deu?
      </h2>
      <SectionCard className="gradient-mesh">
        <WhatEditor
          title={answer.title}
          onTitleChange={(title) => onChange({ title })}
          occurredOn={answer.occurredOn}
          onOccurredOnChange={(occurredOn) => onChange({ occurredOn })}
          amount={
            itemized
              ? null
              : {
                  cents: answer.amountCents,
                  unread: answer.unreadAmount,
                  onChange: (amountCents) => onChange({ amountCents }),
                  onUnread: (unreadAmount) => onChange({ unreadAmount }),
                }
          }
          ready={ready}
          onDone={onDone}
          autoFocus
          aside={itemized ? <TypeSwitch itemized onSwitch={onSwitchType} /> : null}
          items={
            itemized
              ? {
                  store,
                  inputs,
                  serviceFeeCents: serviceFeeCentsOf(
                    itemsTotalCents(store.items),
                    store.expense?.serviceFeeBasisPoints ?? 0,
                  ),
                  fixedFees: store.expense?.fixedFees ?? 0,
                  discountCents: store.expense?.discountCents ?? 0,
                  grandTotal: totalCents,
                }
              : null
          }
        />
      </SectionCard>
      {itemized ? (
        <Button type="button" className="h-12 w-full text-base" disabled={!ready} onClick={onDone}>
          Continuar
        </Button>
      ) : (
        <StartShortcuts
          onScanReceipt={onScanReceipt}
          onVoiceExpense={onVoiceExpense}
          onItems={() => onSwitchType("itemized")}
        />
      )}
    </div>
  );
}

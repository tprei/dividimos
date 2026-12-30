"use client";

import type { DraftState } from "@/expenses/application/draft-store";
import { ItemsSection, type ItemsSectionProps } from "@/expenses/ui/wizard/items-section";
import type { ItemizedInputs } from "@/expenses/ui/wizard/use-itemized-inputs";
import { WhatFields, type WhatFieldsProps } from "@/expenses/ui/wizard/what-fields";

export type ItemsAnswer = Omit<ItemsSectionProps, "autoFocus">;

/** The list of items, wired to the draft and to the amounts as they are typed. */
export function itemsAnswer(
  store: Pick<DraftState, "items" | "addItem" | "removeItem" | "updateItem">,
  inputs: ItemizedInputs,
  totals: Pick<ItemsSectionProps, "serviceFeeCents" | "fixedFees" | "discountCents" | "grandTotal">,
): ItemsAnswer {
  return {
    ...totals,
    items: store.items,
    amountTexts: inputs.amountInputs,
    invalidAmountIds: inputs.invalidAmountIds,
    serviceFeeText: inputs.serviceFeeInput,
    serviceFeeInvalid: inputs.serviceFeeInvalid,
    onDescriptionChange: (itemId, description) => store.updateItem(itemId, { description }),
    onAmountChange: inputs.changeAmount,
    onServiceFeeChange: inputs.changeServiceFee,
    onRemoveItem: store.removeItem,
    onAddItem: store.addItem,
  };
}

export interface WhatEditorProps extends WhatFieldsProps {
  /** Null for a bill with one total. */
  items: ItemsAnswer | null;
}

/** What and how much, open to be changed: a total, or the items that add up to it. */
export function WhatEditor({ items, ...fields }: WhatEditorProps) {
  return (
    <>
      <WhatFields {...fields} />
      {items && <ItemsSection {...items} autoFocus={fields.autoFocus && fields.title.trim() !== ""} />}
    </>
  );
}

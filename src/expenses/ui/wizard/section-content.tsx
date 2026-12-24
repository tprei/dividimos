"use client";

import { ItemsSection, type ItemsSectionProps } from "@/expenses/ui/wizard/items-section";
import { PaymentSection, type PaymentSectionProps } from "@/expenses/ui/wizard/payment-section";
import { SplitSection, type SplitSectionProps } from "@/expenses/ui/wizard/split-section";
import { DetailsStep, type DetailsStepProps } from "@/expenses/ui/wizard/details-step";
import type { ItemizedSectionKey } from "@/expenses/ui/wizard/itemized-bill-form";
import type { ExpenseSplit, Guest } from "@/expenses/application/draft-store";
import type { ExpenseItem } from "@/expenses/domain/draft-expense";
import type { User } from "@/people/domain/person";

export interface SectionContentProps {
  viewerId: string;
  section: ItemizedSectionKey;
  details: DetailsStepProps;
  payment: PaymentSectionProps;
  items: ExpenseItem[];
  amountTexts: Record<string, string>;
  invalidAmountIds: string[];
  serviceFeeText: string;
  serviceFeeCents: number;
  fixedFees: number;
  grandTotal: number;
  participants: User[];
  guests: Guest[];
  splits: ExpenseSplit[];
  expandedId: SplitSectionProps["expandedId"];
  onDescriptionChange: ItemsSectionProps["onDescriptionChange"];
  onAmountChange: ItemsSectionProps["onAmountChange"];
  onServiceFeeChange: ItemsSectionProps["onServiceFeeChange"];
  onRemoveItem: ItemsSectionProps["onRemoveItem"];
  onAddItem: ItemsSectionProps["onAddItem"];
  onToggleItem: SplitSectionProps["onToggleItem"];
  onSaveDivision: SplitSectionProps["onSaveDivision"];
  onUnassign: SplitSectionProps["onUnassign"];
  onCloseDivision: SplitSectionProps["onCloseDivision"];
  onAssignSelected: SplitSectionProps["onAssignSelected"];
}

export function SectionContent({
  viewerId,
  section,
  details,
  payment,
  items,
  amountTexts,
  invalidAmountIds,
  serviceFeeText,
  serviceFeeCents,
  fixedFees,
  grandTotal,
  participants,
  guests,
  splits,
  expandedId,
  onDescriptionChange,
  onAmountChange,
  onServiceFeeChange,
  onRemoveItem,
  onAddItem,
  onToggleItem,
  onSaveDivision,
  onUnassign,
  onCloseDivision,
  onAssignSelected,
}: SectionContentProps) {
  if (section === "account") {
    return <DetailsStep {...details} />;
  }
  if (section === "items") {
    return (
      <ItemsSection
        items={items}
        amountTexts={amountTexts}
        invalidAmountIds={invalidAmountIds}
        serviceFeeText={serviceFeeText}
        serviceFeeCents={serviceFeeCents}
        fixedFees={fixedFees}
        grandTotal={grandTotal}
        onDescriptionChange={onDescriptionChange}
        onAmountChange={onAmountChange}
        onServiceFeeChange={onServiceFeeChange}
        onRemoveItem={onRemoveItem}
        onAddItem={onAddItem}
      />
    );
  }
  if (section === "split") {
    return (
      <SplitSection
        viewerId={viewerId}
        items={items}
        participants={participants}
        guests={guests}
        splits={splits}
        serviceFeeCents={serviceFeeCents}
        fixedFees={fixedFees}
        grandTotal={grandTotal}
        expandedId={expandedId}
        onToggleItem={onToggleItem}
        onSaveDivision={onSaveDivision}
        onUnassign={onUnassign}
        onCloseDivision={onCloseDivision}
        onAssignSelected={onAssignSelected}
      />
    );
  }
  return <PaymentSection {...payment} />;
}

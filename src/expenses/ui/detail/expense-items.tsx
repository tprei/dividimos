"use client";

import { AvatarStack, type AvatarStackPerson } from "@/people/ui/avatar-stack";
import { Money } from "@/shared/ui/money";
import { AmountLine } from "@/expenses/ui/amount-line";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { QuantityPrice } from "@/expenses/ui/quantity-price";
import { formatBRL } from "@/shared/kernel/cents";
import { attributeItem, attributeServiceFee } from "@/expenses/domain/expense-attribution";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { displayNames } from "@/people/domain/display-name";
import { formatServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { SectionHeading } from "@/shared/ui/section-heading";
import type { ExpenseItemAssignmentPayload, ExpenseItemPayload } from "@/ledger/domain/expense-record";

interface ExpenseItemsProps {
  items: ExpenseItemPayload[];
  itemAssignments: ExpenseItemAssignmentPayload[] | null;
  participantName: (participantIndex: number) => string;
  participantId: (participantIndex: number) => string;
  participantAvatarUrl: (participantIndex: number) => string | null;
  participantIsGuest: (participantIndex: number) => boolean;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  discountCents: number;
  showHeading?: boolean;
}

type ItemPerson = AvatarStackPerson & { label: string; amountCents: number };

function buildBreakdownLabel(consumers: Array<{ label: string; amountCents: number }>): string {
  if (consumers.length === 0) return "";
  if (consumers.length === 1) {
    return `Para ${consumers[0].label}, ${formatBRL(consumers[0].amountCents)}`;
  }
  const allEqual = consumers.every((c) => c.amountCents === consumers[0].amountCents);
  const names = consumers.map((c) => c.label);
  const namesText =
    names.length === 2 ? `${names[0]} e ${names[1]}` : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
  if (allEqual) {
    return `Dividido entre ${namesText}, ${formatBRL(consumers[0].amountCents)} cada`;
  }
  return `Dividido entre ${namesText}: ${consumers.map((c) => `${c.label} ${formatBRL(c.amountCents)}`).join(", ")}`;
}

export function ExpenseItems({
  items,
  itemAssignments,
  participantName,
  participantId,
  participantAvatarUrl,
  participantIsGuest,
  serviceFeeBasisPoints,
  fixedFeeCents,
  discountCents,
  showHeading = true,
}: ExpenseItemsProps) {
  const showItemIcons = items.some((item) => isItemIcon(item.icon));
  const names = displayNames(
    [...new Set(itemAssignments?.map((assignment) => assignment.participantIndex))].map((index) => ({
      id: participantId(index),
      name: participantName(index),
      isGuest: participantIsGuest(index),
    })),
    { style: "short" },
  );

  const serviceFeeCents = serviceFeeBasisPoints > 0 ? attributeServiceFee(items, serviceFeeBasisPoints) : null;

  return (
    <section className={showHeading ? "mt-6" : undefined}>
      {showHeading && <SectionHeading title="Itens" />}
      <div className="divide-y divide-border overflow-hidden rounded-2xl border bg-card">
        <ul aria-label="Itens" className="divide-y divide-border">
          {items.map((item, itemIndex) => {
            const attribution = attributeItem(itemIndex, item.totalPriceCents, itemAssignments);
            const consumersById = new Map<string, ItemPerson>();
            for (const { participantIndex, amountCents } of attribution.consumers) {
              const id = participantId(participantIndex);
              const name = participantName(participantIndex);
              consumersById.set(id, {
                id,
                name,
                label: names.get(id) ?? name,
                avatarUrl: participantAvatarUrl(participantIndex),
                isGuest: participantIsGuest(participantIndex),
                amountCents: amountCents + (consumersById.get(id)?.amountCents ?? 0),
              });
            }
            const consumers = [...consumersById.values()].sort((a, b) => b.amountCents - a.amountCents);
            const severalUnits = item.quantityMilliunits !== 1000;
            return (
              <li key={`${item.description}-${itemIndex}`} className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <p
                    title={item.description}
                    className="flex min-w-0 items-center gap-2 text-base leading-5 font-semibold"
                  >
                    {showItemIcons && <ItemIcon icon={item.icon} />}
                    <span className="truncate">{item.description}</span>
                  </p>
                  <Money cents={item.totalPriceCents} size="sm" className="shrink-0 font-semibold" />
                </div>
                {(consumers.length > 0 || severalUnits) && (
                  <div className="mt-1 flex items-center justify-between gap-3">
                    {consumers.length > 0 && (
                      <AvatarStack people={consumers} max={6} size="xs" label={buildBreakdownLabel(consumers)} />
                    )}
                    {severalUnits && (
                      <QuantityPrice
                        quantity={item.quantityMilliunits}
                        unitPriceCents={item.unitPriceCents}
                        className="ml-auto text-xs leading-4"
                      />
                    )}
                  </div>
                )}
                {attribution.unassignedCents !== 0 && (
                  <p className="mt-1 text-xs font-semibold text-destructive-text">
                    {attribution.unassignedCents > 0
                      ? `Sem divisão: ${formatBRL(attribution.unassignedCents)}`
                      : `Divisão acima do item: ${formatBRL(-attribution.unassignedCents)}`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {serviceFeeCents !== null && (
          <AmountLine
            label={`Taxa de serviço (${formatServiceFeeBasisPoints(serviceFeeBasisPoints)})`}
            cents={serviceFeeCents}
            className="min-h-11 px-3"
          />
        )}
        {fixedFeeCents > 0 && <AmountLine label="Taxas fixas" cents={fixedFeeCents} className="min-h-11 px-3" />}
        {discountCents > 0 && <AmountLine label="Desconto" cents={-discountCents} className="min-h-11 px-3" />}
      </div>
    </section>
  );
}

"use client";

import type { BillPerson } from "@/expenses/domain/bill-people";
import { FULL_PERCENT_BASIS_POINTS } from "@/expenses/domain/item-division";
import { DivisionSlider } from "@/expenses/ui/division/division-slider";
import { FixedAmountHelpers } from "@/expenses/ui/division/fixed-amount-helpers";
import { PercentHelpers } from "@/expenses/ui/division/percent-helpers";
import { ShareCell } from "@/expenses/ui/division/share-cell";
import type { ItemDivisionDraft } from "@/expenses/ui/division/use-item-division-draft";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { PersonLabel } from "@/people/ui/person-label";
import { UserAvatar } from "@/people/ui/user-avatar";
import { formatBRL } from "@/shared/kernel/cents";
import { Chip } from "@/shared/ui/chip";
import { Switch } from "@/shared/ui/switch";

type DivisionPersonRowProps = {
  person: BillPerson;
  itemId: string;
  itemName: string;
  itemCents: number;
  invited: boolean;
  draft: ItemDivisionDraft;
};

export function DivisionPersonRow({ person, itemId, itemName, itemCents, invited, draft }: DivisionPersonRowProps) {
  const { mode } = draft;
  const shareId = `${itemId}-share-${person.id}`;
  const target = `${person.name}${person.handle ? ` (@${person.handle})` : ""} em ${itemName}`;
  const content = (
    <>
      {person.isGuest ? (
        <GuestAvatar id={person.id} name={person.name} size="sm" />
      ) : (
        <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" />
      )}
      <PersonLabel name={person.name} handle={person.handle} className="flex-1" nameClassName="text-sm" />
      {!person.isGuest && invited && (
        <Chip tone="warning" className="shrink-0">
          Convite pendente
        </Chip>
      )}
      <ShareCell
        id={shareId}
        shareCents={draft.shareCentsOf(person.id)}
        text={draft.textOf(person.id)}
        inputLabel={mode === "percentage" ? `Percentual de ${target}` : `Valor fixo de ${target}`}
        onFocus={() => draft.touch(person.id)}
        onTextChange={(text) => draft.setText(person.id, text)}
      />
    </>
  );

  if (mode === "equal") {
    return (
      <Switch
        appearance="row"
        checked={draft.includedIds.includes(person.id)}
        onCheckedChange={() => draft.toggle(person.id)}
        aria-label={`Incluir ${target}`}
        aria-describedby={shareId}
      >
        {content}
      </Switch>
    );
  }

  const amount = draft.amountOf(person.id);
  const percent = Math.round(amount / 100);
  const slide = (next: number) => {
    draft.touch(person.id);
    draft.setAmount(person.id, mode === "percentage" ? next * 100 : next);
  };
  return (
    <div className="flex min-h-12 min-w-0 flex-wrap items-center gap-3 px-3 py-2">
      {content}
      {mode === "percentage" ? (
        <DivisionSlider
          ariaLabel={`Percentual deslizante de ${target}`}
          ariaValuetext={`${percent}%`}
          min={0}
          max={FULL_PERCENT_BASIS_POINTS / 100}
          step={1}
          snap={{ step: 5, threshold: 2 }}
          value={percent}
          onChange={slide}
        />
      ) : (
        <DivisionSlider
          ariaLabel={`Valor deslizante de ${target}`}
          ariaValuetext={formatBRL(amount)}
          min={0}
          max={itemCents}
          step={1}
          value={amount}
          onChange={slide}
        />
      )}
      {person.id === draft.helpersTargetId && (
        <div className="basis-full">
          {mode === "percentage" ? (
            <PercentHelpers
              remainingBasisPoints={draft.remainingAmount}
              onAdd={(delta) => draft.setAmount(person.id, Math.min(FULL_PERCENT_BASIS_POINTS, amount + delta))}
            />
          ) : (
            <FixedAmountHelpers
              totalCents={itemCents}
              remainingCents={draft.remainingAmount}
              onAdd={(delta) => draft.setAmount(person.id, amount + delta)}
            />
          )}
        </div>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { billPeople } from "@/expenses/domain/bill-people";
import { guestsLeftOut } from "@/expenses/domain/group-guest";
import { SplitEditor } from "@/expenses/ui/division/split-editor";
import { CheckLine } from "@/expenses/ui/wizard/check-line";
import { ItemParticipants } from "@/expenses/ui/wizard/item-participants";
import { eachPart } from "@/expenses/ui/wizard/share-text";
import { SplitSection } from "@/expenses/ui/wizard/split-section";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import { splitPeopleOf } from "@/expenses/ui/wizard/use-bill-people";
import type { GroupSnapshot } from "@/groups/domain/group";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { formatBRL } from "@/shared/kernel/cents";
import { Skeleton } from "@/shared/ui/skeleton";

export interface DivisionLineProps {
  form: BillForm;
  meId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null when nobody else can come in, as in a saved bill of a conversation. */
  onAddPerson: (() => void) | null;
  group: GroupSnapshot | null;
  isEditing: boolean;
}

/** "Divide": how the total becomes each part, changed right under the answer. */
export function DivisionLine({ form, meId, open, onOpenChange, onAddPerson, group, isEditing }: DivisionLineProps) {
  const { itemized, consumption, people, store } = form;
  const { draft } = consumption;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  useBackHandler(open && expandedId !== null, () => setExpandedId(null));
  const { value, note } = divisionAnswer(form);
  // A saved bill with one total shows only who is on it, and the search brings in the others.
  const leftOut = group && !isEditing ? guestsLeftOut(group.guests, store.guests) : [];
  const toggleConsumer = (id: string) => {
    const guest = leftOut.find((person) => person.id === id);
    if (guest) store.addGroupGuest(guest);
    else consumption.toggle(id);
  };
  return (
    <CheckLine
      label="Divide"
      value={value}
      note={form.awaitsGuests && !itemized ? <Skeleton className="h-5 w-32" /> : note}
      action="Mudar"
      open={open}
      onAct={() => onOpenChange(!open)}
    >
      {itemized ? (
        <div className="space-y-3">
          {group && <ItemParticipants form={form} meId={meId} group={group} />}
          <SplitSection
            items={store.items}
            people={people.splitPeople}
            splits={store.splits}
            serviceFeeCents={form.serviceFeeCents}
            fixedFees={form.fixedFees}
            discountCents={form.discountCents}
            expandedId={expandedId}
            onToggleItem={(itemId) => setExpandedId((current) => (current === itemId ? null : itemId))}
            onSaveDivision={store.setItemDivision}
            onUnassign={store.unassignItem}
            onAssignSelected={(itemIds, personIds) => {
              store.assignItemsEqually(itemIds, personIds);
              setExpandedId(null);
            }}
            onAddPerson={onAddPerson}
          />
        </div>
      ) : (
        <SplitEditor
          label="Quem consumiu"
          people={splitPeopleOf(billPeople(store.participants, [...store.guests, ...leftOut]), meId)}
          mode={draft.mode}
          onModeChange={consumption.setMode}
          included={draft.included}
          onToggle={toggleConsumer}
          basisPointsById={draft.percent.shares}
          centsById={consumption.centsById}
          onShareChange={consumption.setShare}
          completable={consumption.completable}
          onComplete={consumption.complete}
          onSplitEvenly={consumption.canSplitEvenly ? consumption.splitEvenly : null}
          emptyText="Escolha quem consumiu."
          shareVerb="consumiu"
          remainderCents={consumption.remainderCents}
          outText="fora"
          onAddPerson={onAddPerson ?? undefined}
        />
      )}
    </CheckLine>
  );
}

function divisionAnswer(form: BillForm): { value: string; note: string | null } {
  const { itemized, consumption, people, unassignedCount, mineCents } = form;
  const myPart = mineCents > 0 ? `sua parte ${formatBRL(mineCents)}` : "você está fora";
  if (itemized) {
    if (form.totalCents === 0) return { value: "Por item", note: null };
    if (unassignedCount === 0) return { value: "Por item", note: myPart };
    return { value: "Por item", note: unassignedCount === 1 ? "1 item sem ninguém" : `${unassignedCount} itens sem ninguém` };
  }
  const { mode, included } = consumption.draft;
  if (included.length === 0) return { value: "Ninguém ainda", note: null };
  if (mode === "percentage") return { value: "Por porcentagem", note: myPart };
  if (mode === "fixed") return { value: "Por valores", note: myPart };
  if (included.length === 1) {
    return {
      value: `Só ${people.labels.get(included[0]) ?? ""}`.trim(),
      note: formatBRL(consumption.centsById[included[0]] ?? 0),
    };
  }
  return {
    value: included.length === people.peopleIds.length ? "Igual" : `Igual entre ${included.length}`,
    note: eachPart(included, consumption.centsById),
  };
}

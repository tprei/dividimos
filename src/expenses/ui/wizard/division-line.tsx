"use client";

import { useState, type ReactNode } from "react";
import { SplitEditor } from "@/expenses/ui/division/split-editor";
import type { BillRoster } from "@/expenses/ui/wizard/bill-roster";
import { CheckLine } from "@/expenses/ui/wizard/check-line";
import { ItemParticipants } from "@/expenses/ui/wizard/item-participants";
import { eachPart } from "@/expenses/ui/wizard/share-text";
import { SplitSection } from "@/expenses/ui/wizard/split-section";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import { WhoIsIn } from "@/expenses/ui/wizard/who-is-in";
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
  roster: BillRoster;
}

/** "Divide": how the total becomes each part, changed right under the answer. */
export function DivisionLine({ form, meId, open, onOpenChange, onAddPerson, group, roster }: DivisionLineProps) {
  const { itemized, consumption, people, store } = form;
  const { draft } = consumption;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  useBackHandler(open && expandedId !== null, () => setExpandedId(null));
  const { value, note } = divisionAnswer(form, roster);
  let details: ReactNode = note;
  if (form.awaitedGuests === "reading") details = <Skeleton className="h-5 w-32" />;
  else if (group && !open) {
    details = (
      <>
        {note}
        <WhoIsIn people={roster.people} includedIds={roster.includedIds} />
      </>
    );
  }
  return (
    <CheckLine label="Divide" value={value} note={details} action="Mudar" open={open} onAct={() => onOpenChange(!open)}>
      {itemized ? (
        <div className="space-y-3">
          {group && <ItemParticipants shareOf={form.shareOf} meId={meId} roster={roster} />}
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
          people={roster.people}
          mode={draft.mode}
          onModeChange={consumption.setMode}
          included={draft.included}
          onToggle={roster.toggle}
          onIncludeAll={group ? roster.includeAll : null}
          basisPointsById={draft.percent.shares}
          centsById={consumption.centsById}
          onShareChange={consumption.setShare}
          completable={consumption.completable}
          onComplete={consumption.complete}
          onSplitEvenly={consumption.canSplitEvenly ? consumption.splitEvenly : null}
          emptyText="Escolha quem consumiu."
          shareVerb="consumiu"
          remainderCents={consumption.remainderCents}
          fadesOut
          onAddPerson={onAddPerson ?? undefined}
        />
      )}
    </CheckLine>
  );
}

function divisionAnswer(form: BillForm, roster: BillRoster): { value: string; note: string | null } {
  const { itemized, consumption, people, unassignedCount, mineCents } = form;
  const myPart = mineCents > 0 ? `sua parte ${formatBRL(mineCents)}` : null;
  if (itemized) {
    if (form.totalCents === 0) return { value: "Por item", note: null };
    if (unassignedCount === 0) return { value: "Por item", note: myPart };
    return {
      value: "Por item",
      note: unassignedCount === 1 ? "1 item sem ninguém" : `${unassignedCount} itens sem ninguém`,
    };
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
    value: included.length === roster.people.length ? "Igual" : `Igual entre ${included.length}`,
    note: eachPart(included, consumption.centsById),
  };
}

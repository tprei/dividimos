"use client";

import type { BillLine, BillStep } from "@/expenses/domain/wizard-modes";
import { billCompany } from "@/expenses/ui/wizard/bill-company";
import { BillHead } from "@/expenses/ui/wizard/bill-head";
import { CheckBill } from "@/expenses/ui/wizard/check-bill";
import { FindPerson, OtherPerson, type FindPersonProps } from "@/expenses/ui/wizard/find-person";
import { TypeSwitch } from "@/expenses/ui/wizard/type-switch";
import { useBillForm } from "@/expenses/ui/wizard/use-bill-form";
import { useWithWhom } from "@/expenses/ui/wizard/use-with-whom";
import { WithWhom } from "@/expenses/ui/wizard/with-whom";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { SectionCard } from "@/shared/ui/section-card";

/** The two last screens, and the search that both can open. */
export type BillView = Extract<BillStep, "who" | "check"> | "person";

export interface BillFormProps {
  me: Me;
  /** Null while the first question is on screen: what was already answered stays as it is. */
  view: BillView | null;
  openLine: BillLine | null;
  onOpenLine: (line: BillLine | null) => void;
  groups: GroupSnapshot[];
  groupsPending: boolean;
  /** Where the bill already goes, be it a group or a conversation. */
  billGroup: GroupSnapshot | null;
  isEditing: boolean;
  submitting: boolean;
  pendingSave: boolean;
  /** Why nothing can be saved for now, when the reason is outside the form. */
  blockedReason: string | null;
  /** The guests of the bill's group are still being read. */
  awaitsGuests: boolean;
  hasContactPicker: boolean;
  /** Tells whether somebody came in. */
  onPickContacts: () => Promise<boolean>;
  onGo: (step: BillStep) => void;
  /** One tap answered "com quem". */
  onAnswered: () => void;
  onFindPerson: () => void;
  onPersonFound: () => void;
  onRestartDivision: () => void;
  onSwitchType: (type: ExpenseType) => void;
  onDiscardRequest: () => void;
  onSave: () => void;
}

/** With whom, and the bill to check. It stays mounted, so moving between screens loses nothing. */
export function BillForm({
  me, view, openLine, onOpenLine, groups, groupsPending, billGroup, isEditing, submitting, pendingSave,
  blockedReason, awaitsGuests, hasContactPicker, onPickContacts, onGo, onAnswered, onFindPerson, onPersonFound,
  onRestartDivision, onSwitchType, onDiscardRequest, onSave,
}: BillFormProps) {
  const form = useBillForm({ meId: me.id, outsideReason: blockedReason, awaitsGuests });
  const whom = useWithWhom({ me, billGroup, onRestartDivision, onAnswered });
  const company = billCompany(form, me.id, billGroup);

  const find: FindPersonProps = {
    me,
    selectedIds: form.people.peopleIds,
    groupGuests: billGroup?.guests ?? [],
    showSuggestions: openLine === "division",
    hasContactPicker,
    onPickContacts: async () => {
      if (await onPickContacts()) onPersonFound();
    },
    onAddPerson: (person) => {
      whom.addPerson(person);
      onPersonFound();
    },
    onAddGroupGuest: (guest) => {
      form.store.addGroupGuest(guest);
      onPersonFound();
    },
    onAddGuest: (name) => {
      whom.addGuest(name);
      onPersonFound();
    },
  };

  if (view === null) return null;
  if (view === "person") return <OtherPerson {...find} onBack={onPersonFound} />;
  if (view === "who") {
    const startsAlone = groups.length === 0 && !groupsPending && whom.knowsNobody && whom.pickedIds.size === 0;
    return (
      <div className="space-y-4">
        <SectionCard className="gradient-mesh">
          <BillHead
            title={form.title}
            occurredOn={form.occurredOn}
            totalCents={form.totalCents}
            onOpen={() => onGo("what")}
          />
        </SectionCard>
        <h2 tabIndex={-1} data-question className="px-1 text-xl leading-7 font-bold outline-none">Com quem?</h2>
        {startsAlone ? (
          <FindPerson {...find} />
        ) : (
          <WithWhom
            meId={me.id}
            groups={groups}
            groupsPending={groupsPending}
            groupId={company.group?.group.id ?? null}
            onPickGroup={whom.pickGroup}
            newGroupName={whom.newGroupName}
            onNewGroup={whom.nameNewGroup}
            people={whom.people}
            pickedIds={whom.pickedIds}
            onTogglePerson={whom.togglePerson}
            onOtherPerson={onFindPerson}
            answer={company.answer}
            onContinue={() => onGo("check")}
          />
        )}
      </div>
    );
  }

  const staysInConversation = isEditing && billGroup?.group.kind === "dm";
  return (
    <CheckBill
      form={form}
      meId={me.id}
      company={company}
      open={openLine}
      onOpen={onOpenLine}
      onChangeCompany={isEditing ? null : () => onGo("who")}
      onAddPerson={staysInConversation ? null : onFindPerson}
      typeSwitch={isEditing ? null : <TypeSwitch itemized={form.itemized} onSwitch={onSwitchType} />}
      isEditing={isEditing}
      submitting={submitting}
      pendingSave={pendingSave}
      onDiscardRequest={onDiscardRequest}
      onSave={onSave}
    />
  );
}

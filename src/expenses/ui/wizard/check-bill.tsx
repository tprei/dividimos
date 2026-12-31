"use client";

import type { ReactNode } from "react";
import { inviteNote, newcomers } from "@/expenses/domain/bill-people";
import type { BillLine } from "@/expenses/domain/wizard-modes";
import type { BillCompany } from "@/expenses/ui/wizard/bill-company";
import { BillHead } from "@/expenses/ui/wizard/bill-head";
import type { BillRoster } from "@/expenses/ui/wizard/bill-roster";
import { CheckLine } from "@/expenses/ui/wizard/check-line";
import { DivisionLine } from "@/expenses/ui/wizard/division-line";
import type { GroupPeopleProps } from "@/expenses/ui/wizard/group-people";
import { GuestsUnread } from "@/expenses/ui/wizard/guests-unread";
import { PayerLine } from "@/expenses/ui/wizard/payer-line";
import { SavePendingNotice } from "@/expenses/ui/wizard/save-pending-notice";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import { itemsAnswer, WhatEditor } from "@/expenses/ui/wizard/what-editor";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";

export interface CheckBillProps {
  form: BillForm;
  meId: string;
  company: BillCompany;
  roster: BillRoster;
  groupRead: GroupPeopleProps["read"];
  open: BillLine | null;
  onOpen: (line: BillLine | null) => void;
  /** Null when the bill cannot move to other people, as in a saved bill. */
  onChangeCompany: (() => void) | null;
  onAddPerson: (() => void) | null;
  /** Switches between one total and items. Null for a saved bill, which keeps its kind. */
  typeSwitch: ReactNode;
  isEditing: boolean;
  submitting: boolean;
  /** The bill was sent and waits for an answer, so nothing changes until it is known. */
  pendingSave: boolean;
  onDiscardRequest: () => void;
  onSave: () => void;
}

/** The whole bill on one card: every line opens in place, then one button saves it. */
export function CheckBill({
  form,
  meId,
  company,
  roster,
  groupRead,
  open,
  onOpen,
  onChangeCompany,
  onAddPerson,
  typeSwitch,
  isEditing,
  submitting,
  pendingSave,
  onDiscardRequest,
  onSave,
}: CheckBillProps) {
  const { store, people, blocker, netCents } = form;
  const unread = form.awaitedGuests === "failed" && groupRead.status === "failed" ? groupRead : null;
  const toggle = (line: BillLine) => (isOpen: boolean) => onOpen(isOpen ? line : null);
  const involved = new Set(form.involvedIds);
  const note = inviteNote(
    company.group,
    newcomers(
      people.others.filter(({ id }) => involved.has(id)),
      store.expense,
      isEditing,
    ),
    people.labels,
  );

  return (
    <div className="space-y-4">
      <h2 tabIndex={-1} data-question className="sr-only">
        Confira e salve
      </h2>
      <SectionCard className="gradient-mesh" inert={submitting || pendingSave}>
        <WhatLine
          form={form}
          open={open === "what"}
          onOpen={() => onOpen("what")}
          onDone={() => onOpen(form.unassignedCount > 0 ? "division" : null)}
          typeSwitch={typeSwitch}
        />
        <CheckLine
          label="Com"
          leading={company.face}
          value={company.value}
          note={company.note}
          action={onChangeCompany ? company.action : null}
          onAct={onChangeCompany ?? undefined}
        />
        <PayerLine form={form} open={open === "payer"} onOpenChange={toggle("payer")} />
        <DivisionLine
          form={form}
          meId={meId}
          open={open === "division"}
          onOpenChange={toggle("division")}
          onAddPerson={onAddPerson}
          group={company.group}
          roster={roster}
        />
        {unread && (
          <GuestsUnread retrying={unread.retrying} onRetry={unread.onRetry} onGoOn={store.stopAwaitingGuests} />
        )}
      </SectionCard>
      <div className="space-y-3">
        {pendingSave && <SavePendingNotice onDiscardRequest={onDiscardRequest} />}
        {!pendingSave && !unread && blocker !== null && (
          <p role="status" className="px-1 text-sm text-muted-foreground">
            {blocker}
          </p>
        )}
        {blocker === null && netCents !== 0 && (
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 px-1">
            <span className="text-base text-muted-foreground">{netCents > 0 ? "Você recebe" : "Você deve"}</span>
            <Money
              cents={Math.abs(netCents)}
              tone={netCents > 0 ? "positive" : "negative"}
              className="text-xl leading-7 font-bold"
            />
          </p>
        )}
        <Button
          type="button"
          className="h-12 w-full text-base"
          disabled={blocker !== null && !pendingSave}
          pending={submitting}
          pendingLabel="Salvando…"
          onClick={onSave}
        >
          {isEditing ? "Salvar alterações" : "Salvar conta"}
        </Button>
        {!pendingSave && note !== null && <p className="px-1 text-center text-sm text-muted-foreground">{note}</p>}
      </div>
    </div>
  );
}

function WhatLine({
  form,
  open,
  onOpen,
  onDone,
  typeSwitch,
}: {
  form: BillForm;
  open: boolean;
  onOpen: () => void;
  onDone: () => void;
  typeSwitch: ReactNode;
}) {
  const { store, title, occurredOn, totalCents, itemized, itemInputs, serviceFeeCents, fixedFees, discountCents } =
    form;
  if (!open) {
    return <BillHead title={title} occurredOn={occurredOn} totalCents={totalCents} expanded={false} onOpen={onOpen} />;
  }
  const answered = itemized ? itemInputs.valid : form.amountValid;
  const ready = title.trim() !== "" && totalCents > 0 && answered;
  return (
    <>
      <WhatEditor
        title={title}
        onTitleChange={(next) => store.updateExpense({ title: next })}
        occurredOn={occurredOn}
        onOccurredOnChange={store.setOccurredOn}
        amount={
          itemized
            ? null
            : {
                cents: totalCents,
                unread: store.expense?.unreadTotal,
                onChange: (cents) => store.updateExpense({ totalAmountInput: cents }),
                onUnread: (text) => store.updateExpense({ unreadTotal: text }),
              }
        }
        ready={ready}
        onDone={onDone}
        autoFocus={false}
        aside={typeSwitch}
        items={
          itemized
            ? itemsAnswer(store, itemInputs, { serviceFeeCents, fixedFees, discountCents, grandTotal: totalCents })
            : null
        }
      />
      {itemized && (
        <div className="border-t border-border p-3">
          <Button type="button" className="w-full text-base" disabled={!ready} onClick={onDone}>
            OK
          </Button>
        </div>
      )}
    </>
  );
}

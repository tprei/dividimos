"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { joinEntryGroup } from "@/expenses/application/bill-company";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen } from "@/expenses/domain/bill-progress";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { isSavedEdit, writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import type { FirstAnswer } from "@/expenses/ui/wizard/start-bill";
import { ensureDraftOwnedBy } from "@/expenses/ui/wizard/use-wizard-init";
import { todayIsoDate } from "@/shared/kernel/dates";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import { PENDING_CREATE_MESSAGE } from "./pending-create";
import { askBeforeReplacingEdit } from "./saved-edit-question";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface TypedAnswer extends Omit<FirstAnswer, "occurredOn"> {
  occurredOn: string | null;
}

const NOTHING_TYPED: TypedAnswer = { title: "", occurredOn: null, amountCents: 0 };

interface UseWizardWhatInput {
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  flow: Pick<WizardFlow, "ownsDraft" | "dispatch">;
}

/**
 * The first answer. The first thing typed starts a draft, unless one from another visit is
 * still here: then the answer waits on the screen, and nothing is replaced without asking.
 */
export function useWizardWhat({ modes, me, store, flow }: UseWizardWhatInput) {
  const { ownsDraft, dispatch } = flow;
  const [typed, setTyped] = useState(NOTHING_TYPED);
  const hasLeftover =
    !ownsDraft && me !== null && (hasMeaningfulDraft(store, me.id) || isSavedEdit(store.expense));
  const answer: FirstAnswer = ownsDraft
    ? {
        title: store.expense?.title ?? "",
        occurredOn: store.occurredOn ?? todayIsoDate(),
        amountCents: store.totalAmountInput,
      }
    : { ...typed, occurredOn: typed.occurredOn ?? todayIsoDate() };

  function isWaitingForSave(): boolean {
    if (!selectCreatePending(useDraftStore.getState())) return false;
    toast.error(PENDING_CREATE_MESSAGE);
    return true;
  }

  function begin(billType: ExpenseType, { title, occurredOn, amountCents }: TypedAnswer) {
    if (!me) return;
    ensureDraftOwnedBy(me.id);
    const draft = useDraftStore.getState();
    draft.setCurrentUser(me);
    draft.createExpense(title, billType);
    draft.updateExpense({ totalAmountInput: amountCents });
    if (occurredOn) draft.setOccurredOn(occurredOn);
    writeDraftIntent({ kind: "create", draftKey: useDraftStore.getState().draftKey });
    setTyped(NOTHING_TYPED);
    dispatch({ type: "own-draft" });
  }

  function change({ title, occurredOn, amountCents }: Partial<FirstAnswer>) {
    if (!ownsDraft) {
      const next = {
        title: title ?? typed.title,
        occurredOn: occurredOn ?? typed.occurredOn,
        amountCents: amountCents ?? typed.amountCents,
      };
      if (hasLeftover) setTyped(next);
      else if (!isWaitingForSave()) begin("single_amount", next);
      return;
    }
    const draft = useDraftStore.getState();
    if (title !== undefined) draft.updateExpense({ title });
    if (amountCents !== undefined) draft.updateExpense({ totalAmountInput: amountCents });
    if (occurredOn !== undefined) draft.setOccurredOn(occurredOn);
  }

  function goOn() {
    if (!me) return;
    joinEntryGroup(modes, me);
    dispatch({ type: "go-to", ...nextScreen(useDraftStore.getState(), me.id) });
  }

  function askAboutLeftover(billType: ExpenseType) {
    if (askBeforeReplacingEdit(dispatch, () => replaceLeftover(billType))) return;
    dispatch({ type: "ask", dialog: { kind: "discard", reason: "new-bill", start: () => replaceLeftover(billType) } });
  }

  function finish() {
    if (isWaitingForSave()) return;
    if (hasLeftover) {
      askAboutLeftover("single_amount");
      return;
    }
    if (!ownsDraft) begin("single_amount", typed);
    goOn();
  }

  function switchType(billType: ExpenseType) {
    if (isWaitingForSave()) return;
    if (hasLeftover) {
      askAboutLeftover(billType);
      return;
    }
    if (!ownsDraft) {
      begin(billType, typed);
      return;
    }
    if (billType === "single_amount" && store.items.length > 0) {
      dispatch({ type: "ask", dialog: { kind: "discard", reason: "type-switch" } });
      return;
    }
    useDraftStore.getState().setExpenseType(billType);
  }

  /** The leftover draft gives way to what was typed. */
  function replaceLeftover(billType: ExpenseType) {
    begin(billType, typed);
    if (billType === "single_amount") goOn();
  }

  return {
    answer,
    hasLeftover,
    /** Leaving would lose it, because the draft on this device is another bill. */
    hasUnkeptAnswer: hasLeftover && (typed.title.trim() !== "" || typed.amountCents > 0),
    change,
    finish,
    switchType,
    replaceLeftover,
  };
}

export type WizardWhat = ReturnType<typeof useWizardWhat>;

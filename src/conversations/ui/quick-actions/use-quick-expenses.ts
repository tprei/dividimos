"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import {
  chargeAttempts,
  clearSettledDmAttempt,
  confirmDmAttempt,
  dmAttemptScope,
  dmCreateStatus,
  dmPendingView,
  type DmCreateStatus,
  draftAttempts,
  splitAttempts,
  useDmAttempt,
  type DmAttemptStore,
} from "@/conversations/application/quick-expense-attempts";
import type { DmBuild, QuickSplitForm } from "@/conversations/domain/quick-expense";
import {
  buildChargeSend,
  buildDraftSend,
  buildSplitSend,
  chargeToWizard,
  draftToWizard,
} from "@/conversations/domain/quick-expense-sends";
import type { DraftConfirmOutcome } from "@/conversations/ui/composer/chat-ai-input";
import { createExpense } from "@/expenses/application/save-expense";
import type { BillPeople } from "@/expenses/domain/group-people";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { beginAttempt, type AttemptKind } from "@/ledger/infrastructure/attempt-storage";
import type { Me, Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";
import { playSound } from "@/shared/device/sounds";

const SAVED_NOTICE_MS = 1200;

export interface QuickForm<View> {
  open: boolean;
  start: () => void;
  close: () => void;
  status: DmCreateStatus;
  errorMessage: string | undefined;
  /** What a pending or unknown send was built from. */
  frozen: View | undefined;
  save: (view: View, build: () => DmBuild) => Promise<void>;
}

/** One of the small forms over the composer, and the expense it is saving. */
function useQuickForm<View>(store: DmAttemptStore<View>, kind: AttemptKind, scope: string): QuickForm<View> {
  const [open, setOpen] = useState(false);
  const entry = useDmAttempt(store, scope);
  const saved = entry?.state === "saved";
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => {
      clearSettledDmAttempt(store, scope);
      setOpen(false);
    }, SAVED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [saved, scope, store]);

  return {
    open,
    close,
    start: () => {
      clearSettledDmAttempt(store, scope);
      beginAttempt(kind, scope);
      setOpen(true);
    },
    status: dmCreateStatus(entry),
    errorMessage: entry?.state === "refused" ? entry.message : undefined,
    frozen: dmPendingView(entry)?.view,
    save: async (view: View, build: () => DmBuild) => {
      const outcome = await confirmDmAttempt({ store, kind, scope, view, build, send: createExpense });
      if (outcome.kind !== "saved") return;
      haptics.success();
      playSound("nota");
      if (outcome.notice) toast(outcome.notice);
    },
  };
}

/** Opens the wizard with what a short form already knows. */
function useWizardHandoff(me: Me, groupId: string, toWizard: typeof chargeToWizard) {
  const router = useRouter();
  return useCallback(
    (result: TypedExpense, person: Person) => {
      const handoff = toWizard(groupId, result, me, person);
      if ("error" in handoff) toast.error(handoff.error);
      else router.push(handoff.redirect);
    },
    [groupId, me, router, toWizard],
  );
}

export interface QuickExpensesInput {
  me: Me;
  groupId: string;
  /** Everyone else who can be charged here. Keep the same array between renders. */
  others: readonly Person[];
  /** Who a bill here can be split among, me and the others when absent. Keep the same object between renders. */
  company?: BillPeople;
}

export interface QuickExpenses {
  scope: string;
  me: Me;
  others: readonly Person[];
  company: BillPeople;
  charge: QuickForm<TypedExpense>;
  split: QuickForm<QuickSplitForm>;
  chargeAnchor: HTMLElement | null;
  /** An expense is on its way, so the open form stays where it is. */
  sending: boolean;
  startCharge: (anchor: HTMLElement) => void;
  startSplit: () => void;
  confirmCharge: (result: TypedExpense, person: Person) => void;
  editCharge: (result: TypedExpense, person: Person) => void;
  confirmSplit: (form: QuickSplitForm) => void;
  closeForms: () => void;
}

/** The two short forms over a chat's composer: charge one person, or split a bill. */
export function useQuickExpenses({ me, groupId, others, company: groupCompany }: QuickExpensesInput): QuickExpenses {
  const scope = dmAttemptScope(me.id, groupId);
  const charge = useQuickForm(chargeAttempts, "dm-charge", scope);
  const split = useQuickForm(splitAttempts, "dm-split", scope);
  const editCharge = useWizardHandoff(me, groupId, chargeToWizard);
  const [chargeAnchor, setChargeAnchor] = useState<HTMLElement | null>(null);
  const company = useMemo<BillPeople>(
    () => groupCompany ?? { participants: [me, ...others] },
    [groupCompany, me, others],
  );
  const { close: closeCharge } = charge;
  const { close: closeSplit } = split;
  const closeForms = useCallback(() => {
    closeCharge();
    closeSplit();
  }, [closeCharge, closeSplit]);
  const sending = charge.status === "confirming" || split.status === "confirming";

  return {
    scope,
    me,
    others,
    company,
    charge,
    split,
    chargeAnchor,
    sending,
    startCharge: (anchor: HTMLElement) => {
      if (sending) return;
      closeSplit();
      setChargeAnchor(anchor);
      charge.start();
    },
    startSplit: () => {
      if (sending) return;
      closeCharge();
      split.start();
    },
    confirmCharge: (result, person) => void charge.save(result, () => buildChargeSend(groupId, result, me, person)),
    editCharge,
    confirmSplit: (form) =>
      void split.save(form, () =>
        buildSplitSend(
          groupId,
          form,
          company.participants.map(({ id }) => id),
          company.guests,
        ),
      ),
    closeForms,
  };
}

/** The bill the AI wrote from a message between two people, until it is saved or thrown away. */
export function useQuickDraft({ me, groupId, counterparty }: { me: Me; groupId: string; counterparty: Person }) {
  const router = useRouter();
  const scope = dmAttemptScope(me.id, groupId);
  const pendingDraft = dmPendingView(useDmAttempt(draftAttempts, scope));
  const handOff = useWizardHandoff(me, groupId, draftToWizard);
  const editDraft = useCallback((result: TypedExpense) => handOff(result, counterparty), [handOff, counterparty]);
  const startDraft = useCallback(() => beginAttempt("dm-draft", scope), [scope]);

  const confirmDraft = useCallback(
    async (result: TypedExpense): Promise<DraftConfirmOutcome> => {
      const outcome = await confirmDmAttempt({
        store: draftAttempts,
        kind: "dm-draft",
        scope,
        view: result,
        build: () => buildDraftSend(groupId, result, me, counterparty),
        send: createExpense,
      });
      switch (outcome.kind) {
        case "saved":
          if (outcome.notice) toast(outcome.notice);
          return { expenseId: outcome.expenseId };
        case "refused":
          return { error: outcome.message };
        case "redirect":
          router.push(outcome.url);
          return { openedWizard: true };
        case "unresolved":
          return { unresolved: true };
      }
    },
    [groupId, me, counterparty, router, scope],
  );

  return { pendingDraft, startDraft, confirmDraft, editDraft };
}

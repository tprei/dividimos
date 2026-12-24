"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  chargeAttempts,
  clearSettledDmAttempt,
  confirmDmAttempt,
  dmAttemptScope,
  dmCreateStatus,
  dmPendingView,
  draftAttempts,
  splitAttempts,
  useDmAttempt,
  type DmAttemptStore,
} from "@/conversations/application/quick-expense-attempts";
import {
  resolveDraftActors,
  wizardUrl,
  type DmBuild,
  type QuickSplitForm,
  type QuickSplitResult,
} from "@/conversations/domain/quick-expense";
import { buildChargeSend, buildDraftSend, buildSplitSend } from "@/conversations/domain/quick-expense-sends";
import type { DraftConfirmOutcome } from "@/conversations/ui/composer/chat-ai-input";
import { createExpense } from "@/expenses/application/save-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { beginAttempt, type AttemptKind } from "@/ledger/infrastructure/attempt-storage";
import type { Me, Person } from "@/people/domain/person";
import { haptics } from "@/shared/device/haptics";

const SAVED_NOTICE_MS = 1200;

/** One of the small forms over the composer, and the expense it is saving. */
function useQuickForm<View>(store: DmAttemptStore<View>, kind: AttemptKind, scope: string) {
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
    toggle: () => {
      clearSettledDmAttempt(store, scope);
      beginAttempt(kind, scope);
      setOpen((current) => !current);
    },
    status: dmCreateStatus(entry),
    errorMessage: entry?.state === "refused" ? entry.message : undefined,
    frozen: dmPendingView(entry)?.view,
    save: async (view: View, build: () => DmBuild) => {
      const outcome = await confirmDmAttempt({ store, kind, scope, view, build, send: createExpense });
      if (outcome.kind === "saved") haptics.success();
    },
  };
}

type QuickExpensesInput = { me: Me; groupId: string; counterparty: Person };

/** The three ways of adding an expense without leaving the conversation: charge, split, and typing it. */
export function useQuickExpenses({ me, groupId, counterparty }: QuickExpensesInput) {
  const router = useRouter();
  const scope = dmAttemptScope(me.id, groupId);
  const charge = useQuickForm(chargeAttempts, "dm-charge", scope);
  const split = useQuickForm(splitAttempts, "dm-split", scope);
  const pendingDraft = dmPendingView(useDmAttempt(draftAttempts, scope));
  const { close: closeCharge } = charge;
  const { close: closeSplit } = split;
  const closeForms = useCallback(() => {
    closeCharge();
    closeSplit();
  }, [closeCharge, closeSplit]);
  const sending = charge.status === "confirming" || split.status === "confirming";

  const editDraft = useCallback(
    (result: TypedExpense) => {
      const resolution = resolveDraftActors(result, me, counterparty);
      if (resolution.kind === "error") toast.error(resolution.message);
      else router.push(wizardUrl(groupId, result, resolution.actors));
    },
    [groupId, me, counterparty, router],
  );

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
          return { expenseId: outcome.expenseId };
        case "refused":
          return { error: outcome.message };
        case "redirect":
          router.push(outcome.url);
          return { expenseId: "" };
        case "unresolved":
          return { unresolved: true };
      }
    },
    [groupId, me, counterparty, router, scope],
  );

  return {
    scope,
    charge,
    split,
    /** An expense is on its way, so the open form stays where it is. */
    sending,
    confirmCharge: (result: TypedExpense) =>
      charge.save(result, () => buildChargeSend(groupId, result, me, counterparty)),
    confirmSplit: (result: QuickSplitResult, form: QuickSplitForm) =>
      split.save(form, () => buildSplitSend(groupId, result, me, counterparty)),
    pendingDraft,
    confirmDraft,
    editDraft,
    closeForms,
  };
}

export type QuickExpenses = ReturnType<typeof useQuickExpenses>;

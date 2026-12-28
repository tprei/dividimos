"use client";

import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { pickContacts } from "@/people/infrastructure/phone-contacts";
import { addGuestToBill } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import { nextScreen, screenAt, type BillScreen } from "@/expenses/domain/bill-progress";
import { isSavedEdit } from "@/expenses/domain/expense-draft";
import { useWizardInit } from "@/expenses/ui/wizard/use-wizard-init";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { NO_CONFLICT } from "./expense-conflict";
import { askBeforeReplacingDraft, askBeforeReplacingEdit, discardDraft } from "./saved-edit-question";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseWizardSelectionInput {
  router: { replace: (url: string) => void };
  modes: WizardModes;
  me: WizardData["me"];
  flow: Pick<WizardFlow, "resumedEditExpenseId" | "dispatch">;
}

export function useWizardSelection({ router, modes, me, flow }: UseWizardSelectionInput) {
  const { resumedEditExpenseId, dispatch } = flow;

  const activeEditId = modes.editExpenseId ?? resumedEditExpenseId;
  const effectiveBaseVersionNo = useDraftStore((s) =>
    s.expense !== null && s.expense.id === activeEditId ? (s.expense.recordedVersionNo ?? null) : null,
  );

  const [conflictEditId, setConflictEditId] = useState(activeEditId);
  if (conflictEditId !== activeEditId) {
    setConflictEditId(activeEditId);
    dispatch({ type: "conflict", conflict: NO_CONFLICT });
  }

  const opening = useMemo(
    () => ({
      onOpen: (screen: BillScreen) => dispatch({ type: "open-bill", ...screen, resumed: modes.resumesDraft }),
      onStartEditing: () => dispatch({ type: "start-editing" }),
      onSetIsDmMode: (isDmMode: boolean) => dispatch({ type: "set-dm-mode", isDmMode }),
      onStartNew: (start: () => void) => {
        if (!askBeforeReplacingDraft(dispatch, me?.id ?? "", start)) start();
      },
    }),
    [dispatch, me, modes.resumesDraft],
  );
  const [editAttempt, setEditAttempt] = useState(0);
  const retryEdit = useCallback(() => setEditAttempt((attempt) => attempt + 1), []);
  const resumeDraft = useCallback(() => {
    const draft = useDraftStore.getState();
    if (!draft.expense || !me) return;

    if (!isSavedEdit(draft.expense)) {
      dispatch({ type: "open-bill", ...nextScreen(draft, me.id), resumed: true });
      return;
    }
    dispatch({ type: "open-bill", ...screenAt("check", draft) });
    dispatch({ type: "resume-edit", expenseId: draft.expense.id });
  }, [me, dispatch]);

  /** `?edit=<id>` arrived while the draft holds work that opening the recorded bill would replace. */
  function askBeforeOpeningEdit(editId: string) {
    const goBackToBill = () => router.replace(`/app/bill/${editId}`);
    const keepEdit = useDraftStore.getState().expense?.id === editId ? resumeDraft : goBackToBill;
    if (askBeforeReplacingEdit(dispatch, retryEdit, keepEdit)) return;
    const onDiscard = () => {
      discardDraft(dispatch);
      retryEdit();
    };
    dispatch({ type: "ask", dialog: { kind: "discard", reason: "banner-discard", onDiscard, onKeep: goBackToBill } });
  }

  useWizardInit({
    modes,
    me,
    editAttempt,
    resumedEditExpenseId,
    onEditOverDraft: askBeforeOpeningEdit,
    ...opening,
  });

  /** Tells whether somebody came in. */
  const handlePickContacts = useCallback(async (): Promise<boolean> => {
    const result = await pickContacts();
    if (result.status === "cancelled") return false;
    if (result.status === "unsupported") {
      toast.error("Seu dispositivo não suporta escolher contatos do celular.");
      return false;
    }
    if (result.status === "permission_denied") {
      toast.error("Permissão de contatos negada. Verifique as configurações do app.");
      return false;
    }
    if (result.status === "error") {
      toast.error("Não foi possível abrir os contatos. Tente novamente.");
      return false;
    }
    if (result.contacts.length === 0) {
      toast.error("Nenhum contato com telefone selecionado.");
      return false;
    }
    const guests = result.contacts.map(({ name, phone }) => ({ name: name || phone, phone }));
    guests.forEach(({ name, phone }) => addGuestToBill(name, phone));
    toast.success(
      guests.length === 1
        ? "Contato adicionado como convidado."
        : `${guests.length} contatos adicionados como convidados.`,
    );
    return true;
  }, []);

  return {
    activeEditId,
    effectiveBaseVersionNo,
    retryEdit,
    resumeDraft,
    handlePickContacts,
  };
}

export type WizardSelection = ReturnType<typeof useWizardSelection>;

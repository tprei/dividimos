"use client";

import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { pickContacts } from "@/people/infrastructure/phone-contacts";
import { addGuestToBill } from "@/expenses/application/bill-company";
import type { BillScreen } from "@/expenses/domain/bill-progress";
import { useWizardInit, type EditBaseVersion } from "@/expenses/ui/wizard/use-wizard-init";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { NO_CONFLICT } from "./expense-conflict";
import { askBeforeReplacingDraft } from "./saved-edit-question";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseWizardSelectionInput {
  modes: WizardModes;
  me: WizardData["me"];
  flow: Pick<WizardFlow, "resumedEditExpenseId" | "editBase" | "dispatch">;
}

export function useWizardSelection({ modes, me, flow }: UseWizardSelectionInput) {
  const { resumedEditExpenseId, editBase, dispatch } = flow;

  const activeEditId = modes.editExpenseId ?? resumedEditExpenseId;
  const effectiveBaseVersionNo =
    editBase !== null && editBase.expenseId === activeEditId ? editBase.versionNo : null;

  const [conflictEditId, setConflictEditId] = useState(activeEditId);
  if (conflictEditId !== activeEditId) {
    setConflictEditId(activeEditId);
    dispatch({ type: "conflict", conflict: NO_CONFLICT });
  }

  const opening = useMemo(
    () => ({
      onOpen: (screen: BillScreen) => dispatch({ type: "open-bill", ...screen, resumed: modes.resumesDraft }),
      onSetIsEditing: (isEditing: boolean) => dispatch({ type: "start-editing", isEditing }),
      onSetIsDmMode: (isDmMode: boolean) => dispatch({ type: "set-dm-mode", isDmMode }),
      onSetEditBase: (base: EditBaseVersion) => dispatch({ type: "set-edit-base", base }),
      onStartNew: (start: () => void) => {
        if (!askBeforeReplacingDraft(dispatch, me?.id ?? "", start)) start();
      },
    }),
    [dispatch, me, modes.resumesDraft],
  );
  const [editAttempt, setEditAttempt] = useState(0);
  const retryEdit = useCallback(() => setEditAttempt((attempt) => attempt + 1), []);
  useWizardInit({ modes, me, editAttempt, resumedEditExpenseId, ...opening });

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
    handlePickContacts,
  };
}

export type WizardSelection = ReturnType<typeof useWizardSelection>;

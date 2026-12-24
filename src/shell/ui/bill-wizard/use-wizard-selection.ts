"use client";

import { useCallback, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { pickContacts } from "@/people/infrastructure/phone-contacts";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { groupIdOfSelection } from "@/expenses/domain/expense-draft";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { useScanDraftContext } from "@/expenses/ui/wizard/use-scan-draft-context";
import { useWizardInit, type EditBaseVersion } from "@/expenses/ui/wizard/use-wizard-init";
import type { Step, WizardModes } from "@/expenses/domain/wizard-modes";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import { NO_CONFLICT } from "./expense-conflict";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow";

interface UseWizardSelectionInput {
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  flow: WizardFlow;
}

export function useWizardSelection({ modes, me, store, flow }: UseWizardSelectionInput) {
  const { step, pendingGroupId, reviewingScan, resumedEditExpenseId, editBase, dispatch } = flow;

  const selectedGroupId = store.expense ? (store.expense.groupId || null) : pendingGroupId;

  const handleSelectGroup = useCallback(
    (selection: string | null) => {
      const draftStore = useDraftStore.getState();
      draftStore.setGroupSelection(selection);
      dispatch({ type: "pick-group", groupId: draftStore.expense ? null : groupIdOfSelection(selection) });
      if (selection === "dm") return;
      for (const p of [...draftStore.participants]) {
        if (p.id !== me?.id) draftStore.removeParticipant(p.id);
      }
      if (!selection || !me) return;
      const snapshot = useAppStore.getState().groups[selection];
      if (!snapshot) return;
      for (const member of otherAcceptedMembers(snapshot.members, me.id)) {
        draftStore.addParticipant(member.user);
      }
    },
    [me, dispatch],
  );

  const {
    scanDraftContext,
    setScanDraftContext,
    onSelectGroup: onScanSelectGroup,
    onAddParticipant: onScanAddParticipant,
    onRemoveParticipant: onScanRemoveParticipant,
    onAddGuest: onScanAddGuest,
    onRemoveGuest: onScanRemoveGuest,
    addGuestContacts,
  } = useScanDraftContext({
    me,
    reviewingScan,
    onSelectGroupDefault: handleSelectGroup,
  });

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
      onSetPendingGroupId: (groupId: string | null) => dispatch({ type: "pick-group", groupId }),
      onSetBillType: (billType: ExpenseType) => dispatch({ type: "choose-type", billType }),
      onSetStep: (next: Step) => dispatch({ type: "go-to", step: next }),
      onSetIsEditing: (isEditing: boolean) => dispatch({ type: "start-editing", isEditing }),
      onSetIsDmMode: (isDmMode: boolean) => dispatch({ type: "set-dm-mode", isDmMode }),
      onSetEditBase: (base: EditBaseVersion) => dispatch({ type: "set-edit-base", base }),
    }),
    [dispatch],
  );
  const [editAttempt, setEditAttempt] = useState(0);
  useWizardInit({ modes, me, step, editAttempt, ...opening });

  const handlePickContacts = useCallback(async () => {
    const result = await pickContacts();
    if (result.status === "cancelled") return;
    if (result.status === "unsupported") {
      toast.error("Seu dispositivo não suporta escolher contatos do celular.");
      return;
    }
    if (result.status === "permission_denied") {
      toast.error("Permissão de contatos negada. Verifique as configurações do app.");
      return;
    }
    if (result.status === "error") {
      toast.error("Não foi possível abrir os contatos. Tente novamente.");
      return;
    }
    if (result.contacts.length === 0) {
      toast.error("Nenhum contato com telefone selecionado.");
      return;
    }
    addGuestContacts(result.contacts);
    toast.success(
      result.contacts.length === 1
        ? "Contato adicionado como convidado."
        : `${result.contacts.length} contatos adicionados como convidados.`,
    );
  }, [addGuestContacts]);

  return {
    selectedGroupId,
    handleSelectGroup,
    scanDraftContext,
    setScanDraftContext,
    onScanSelectGroup,
    onScanAddParticipant,
    onScanRemoveParticipant,
    onScanAddGuest,
    onScanRemoveGuest,
    addGuestContacts,
    activeEditId,
    effectiveBaseVersionNo,
    retryEdit: () => setEditAttempt((attempt) => attempt + 1),
    handlePickContacts,
  };
}

export type WizardSelection = ReturnType<typeof useWizardSelection>;

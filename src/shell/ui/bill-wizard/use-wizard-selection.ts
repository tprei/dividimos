"use client";

import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { pickContacts } from "@/people/infrastructure/phone-contacts";
import { useDraftStore } from "@/expenses/application/draft-store";
import { useAppStore } from "@/store/app-store";
import { groupIdOfSelection } from "@/expenses/domain/expense-draft";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { useScanDraftContext } from "@/expenses/ui/wizard/use-scan-draft-context";
import { useWizardInit } from "@/expenses/ui/wizard/use-wizard-init";
import type { WizardModes } from "@/expenses/domain/wizard-modes";
import { NO_CONFLICT } from "./expense-conflict";
import type { WizardData } from "./use-wizard-data";
import type { WizardFlow } from "./use-wizard-flow-state";

interface UseWizardSelectionInput {
  modes: WizardModes;
  me: WizardData["me"];
  store: WizardData["store"];
  flow: WizardFlow;
}

export function useWizardSelection({ modes, me, store, flow }: UseWizardSelectionInput) {
  const {
    step,
    pendingGroupId,
    reviewingScan,
    resumedEditExpenseId,
    editBase,
    setPendingGroupId,
    setBillType,
    setStep,
    setIsEditing,
    setIsDmMode,
    setEditBase,
    setConflict,
  } = flow;

  const selectedGroupId = store.expense ? (store.expense.groupId || null) : pendingGroupId;

  const handleSelectGroup = useCallback(
    (selection: string | null) => {
      const draftStore = useDraftStore.getState();
      draftStore.setGroupSelection(selection);
      setPendingGroupId(draftStore.expense ? null : groupIdOfSelection(selection));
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
    [me, setPendingGroupId],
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
    setConflict(NO_CONFLICT);
  }

  const [editAttempt, setEditAttempt] = useState(0);
  useWizardInit({
    modes,
    me,
    step,
    editAttempt,
    onSetPendingGroupId: setPendingGroupId,
    onSetBillType: setBillType,
    onSetStep: setStep,
    onSetIsEditing: setIsEditing,
    onSetIsDmMode: setIsDmMode,
    onSetEditBase: setEditBase,
  });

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

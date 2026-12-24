"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { selectRecordedExpenseDetail } from "@/expenses/application/expense-rows";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";
import { getDraftOwner, setDraftOwner } from "@/expenses/infrastructure/draft-storage";
import type { ExpenseDetail, ExpenseType } from "@/ledger/domain/expense-record";
import type { Me, Person } from "@/people/domain/person";
import type { Step, WizardModes } from "@/expenses/domain/wizard-modes";
import { writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";


function resolveChatDraftActors(
  groupId: string,
  me: Me,
  participantIds: string[] | undefined,
  payerId: string | undefined,
): { users: Person[]; payerId: string } | null {
  if (participantIds === undefined && payerId === undefined) {
    return null;
  }
  if (!participantIds || participantIds.length !== 2 || !payerId) return null;
  if (new Set(participantIds).size !== participantIds.length || !participantIds.includes(payerId)) {
    return null;
  }

  const snapshot = useAppStore.getState().groups[groupId];
  const acceptedMembers = snapshot?.members.filter((member) => member.status === "accepted") ?? [];
  const membersById = new Map(acceptedMembers.map((member) => [member.userId, member]));
  if (!membersById.has(me.id)) return null;

  const users = participantIds.flatMap((userId): Person[] => {
    if (userId === me.id) return [me];
    const member = membersById.get(userId);
    return member ? [member.user] : [];
  });
  return users.length === participantIds.length ? { users, payerId } : null;
}

/**
 * Starts, or keeps, the draft behind a bill-type choice.
 *
 * Returning to the type step and picking the same kind of bill again is
 * navigation, not a reset. Minting a fresh draft there threw away items,
 * guests, payers and splits the user had already entered, with no warning and
 * no way back.
 */
export function selectDraftForType(
  draftStore: Pick<
    ReturnType<typeof useDraftStore.getState>,
    "expense" | "createExpense" | "updateExpense"
  >,
  type: ExpenseType,
  pendingGroupId: string | null,
): void {
  const draft = draftStore.expense;
  if (draft && draft.expenseType === type) {
    return;
  }

  if (type === "single_amount") {
    draftStore.createExpense("", "single_amount");
    return;
  }
  draftStore.createExpense("", "itemized", undefined, pendingGroupId ?? undefined);
}

export interface EditBaseVersion {
  expenseId: string;
  versionNo: number;
}

export interface WizardInitInput {
  modes: WizardModes;
  me: Me | null;
  step: string;
  editAttempt: number;
  onSetPendingGroupId: (groupId: string | null) => void;
  onSetBillType: (type: ExpenseType) => void;
  onSetStep: (step: Step) => void;
  onSetIsEditing: (isEditing: boolean) => void;
  onSetIsDmMode: (isDm: boolean) => void;
  onSetEditBase: (base: EditBaseVersion) => void;
}


export function ensureDraftOwnedBy(meId: string | null): void {
  if (meId === null) return;
  if (getDraftOwner() === meId) return;
  // A frozen create keeps its owner until the server confirms or refuses it.
  if (selectCreatePending(useDraftStore.getState())) return;
  if (useDraftStore.getState().expense !== null) {
    useDraftStore.getState().reset();
  }
  setDraftOwner(meId);
}

export function useWizardInit({
  modes,
  me,
  step,
  editAttempt,
  onSetPendingGroupId,
  onSetBillType,
  onSetStep,
  onSetIsEditing,
  onSetIsDmMode,
  onSetEditBase,
}: WizardInitInput) {
  const dmLoadedRef = useRef(false);
  const draftEditLoadedRef = useRef(false);
  const editLoadedForRef = useRef<string | null>(null);
  const voiceStepRef = useRef(false);

  // DM quick-charge mode: consume ?dm=<userId>&groupId=<id>&type=<expenseType>.
  useEffect(() => {
    if (!modes.dm || !me || dmLoadedRef.current || selectCreatePending(useDraftStore.getState())) return;
    dmLoadedRef.current = true;

    const snapshot = useAppStore.getState().groups[modes.dm.groupId];
    const counterpartyMember = snapshot?.members.find((m) => m.userId === modes.dm?.userId);
    if (!counterpartyMember) return;

    const counterparty = counterpartyMember.user;
    const draftStore = useDraftStore.getState();
    draftStore.setCurrentUser(me);
    onSetIsDmMode(true);

    if (modes.dm.type === "single_amount") {
      draftStore.createExpenseFromDm(modes.dm.groupId, counterparty);
      draftStore.updateExpense({ title: `Cobrança - ${counterpartyMember.user.name.split(" ")[0]}` });
      onSetBillType("single_amount");
      onSetStep("info");
    } else {
      draftStore.createExpense("", "itemized", undefined, modes.dm.groupId);
      draftStore.addParticipant(counterparty);
      onSetBillType("itemized");
      onSetStep("info");
    }
  }, [modes.dm, me, onSetIsDmMode, onSetBillType, onSetStep]);

  // Chat draft edit mode: consume ?groupId=<id>&title=<text>&amount=<cents>.
  useEffect(() => {
    if (!modes.chatDraft || !me || draftEditLoadedRef.current || selectCreatePending(useDraftStore.getState())) return;
    draftEditLoadedRef.current = true;

    const chatDraft = modes.chatDraft;
    const explicitActors = chatDraft.participantIds !== undefined || chatDraft.payerId !== undefined;
    const actors = explicitActors
      ? resolveChatDraftActors(chatDraft.groupId, me, chatDraft.participantIds, chatDraft.payerId)
      : null;
    if (explicitActors && !actors) return;
    const draftStore = useDraftStore.getState();
    const currentUser = me;
    draftStore.setCurrentUser(currentUser);
    onSetIsDmMode(false);
    draftStore.createExpense(
      chatDraft.title,
      chatDraft.expenseType,
      undefined,
      chatDraft.groupId,
    );
    draftStore.updateExpense({ totalAmountInput: chatDraft.amountCents });
    onSetBillType(chatDraft.expenseType);

    if (actors) {
      for (const user of actors.users) {
        if (user.id !== currentUser.id) draftStore.addParticipant(user);
      }
      if (chatDraft.expenseType === "single_amount") {
        // The chat message already named who splits and who paid, so the
        // draft opens with those actors applied.
        draftStore.splitBillEqually(actors.users.map((user) => user.id));
        draftStore.setPayerFull(actors.payerId);
      }
    } else {
      // No actor set in the URL: the draft opens with the group's accepted
      // members, the same as any other new bill for that group.
      const snapshot = useAppStore.getState().groups[chatDraft.groupId];
      for (const member of snapshot?.members ?? []) {
        if (member.userId === me.id || member.status !== "accepted") continue;
        draftStore.addParticipant(member.user);
      }
    }

    onSetStep("info");
  }, [modes.chatDraft, me, onSetIsDmMode, onSetBillType, onSetStep]);

  // Edit mode: consume ?edit=<id> from the store's cached expense detail.
  useEffect(() => {
    const editId = modes.editExpenseId;
    if (!editId) {
      editLoadedForRef.current = null;
      return;
    }
    if (!me || editLoadedForRef.current === editId || selectCreatePending(useDraftStore.getState())) return;

    const hydrate = (detail: ExpenseDetail) => {
      editLoadedForRef.current = editId;
      const snapshot = useAppStore.getState().groups[detail.expense.groupId];
      const draftStore = useDraftStore.getState();
      draftStore.setCurrentUser(me);
      draftStore.hydrateFromDetail(detail, snapshot?.members ?? []);

      const hydrated = useDraftStore.getState();
      // Pin the last recorded version: the write path checks against it. The shown
      // version can be older when the newest recorded version is invalid.
      writeDraftIntent({
        kind: "edit",
        expenseId: editId,
        expectedVersionNo: detail.expense.lastRecordedVersionNo,
        draftKey: hydrated.draftKey,
      });
      onSetEditBase({ expenseId: editId, versionNo: detail.expense.lastRecordedVersionNo });
      onSetIsEditing(true);
      onSetBillType(hydrated.expense?.expenseType ?? "single_amount");

      if (hydrated.expense?.expenseType === "single_amount") {
        onSetStep("info");
      } else if (hydrated.payers.length > 0) {
        onSetStep("payer");
      } else if (hydrated.items.length > 0) {
        onSetStep("items");
      } else {
        onSetStep("participants");
      }
    };

    // List reads update health without its detail; trust a detail only when health names the same version.
    const trustedDetail = () => selectRecordedExpenseDetail(useAppStore.getState(), editId);
    const cached = trustedDetail();
    if (cached) {
      hydrate(cached);
      return;
    }

    let active = true;
    void loadExpense(editId)
      .then(() => {
        if (!active) return;
        const detail = trustedDetail();
        if (detail) hydrate(detail);
      })
      .catch((e) => {
        if (!active) return;
        toast.error(requestErrorMessage(e));
      });
    return () => { active = false; };
  }, [modes.editExpenseId, me, editAttempt, onSetIsEditing, onSetBillType, onSetStep, onSetEditBase]);

  useEffect(() => {
    const groupIdParam = modes.entryGroupId;
    if (!groupIdParam || modes.dm || step === "type" || !me) return;
    if (useDraftStore.getState().expense?.groupId) return;

    const snapshot = useAppStore.getState().groups[groupIdParam];
    if (!snapshot) return;

    onSetPendingGroupId(groupIdParam);
    const draftStore = useDraftStore.getState();
    draftStore.setGroupSelection(groupIdParam);
    const hasOthers = draftStore.participants.some((p) => p.id !== me.id);
    if (hasOthers) return;
    for (const member of snapshot.members) {
      if (member.userId === me.id || member.status !== "accepted") continue;
      draftStore.addParticipant(member.user);
    }
  }, [step, modes.entryGroupId, modes.dm, me, onSetPendingGroupId]);

  useEffect(() => {
    const stepParam = modes.entryStep;
    if (!stepParam || voiceStepRef.current) return;
    if (stepParam !== "payer" && stepParam !== "participants") return;
    const storeState = useDraftStore.getState();
    if (storeState.expense) {
      voiceStepRef.current = true;
      onSetBillType(storeState.expense.expenseType);
      onSetStep(stepParam);
    }
  }, [modes.entryStep, onSetBillType, onSetStep]);
}

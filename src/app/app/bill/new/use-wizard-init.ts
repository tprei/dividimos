"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { meToUser } from "@/hooks/use-auth";
import { refreshExpense } from "@/lib/sync/ledger-expense-read";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { useAppStore } from "@/stores/app-store";
import { selectRecordedExpenseDetail } from "@/stores/app-selectors";
import { selectCreatePending, useBillStore } from "@/stores/bill-store";
import { getDraftOwner, setDraftOwner } from "@/lib/bill-draft-isolation";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import type { UserProfile } from "@/people/domain/person";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import type { User } from "@/people/domain/person";
import type { Step, WizardModes } from "./wizard-modes";
import { writeDraftIntent } from "@/lib/draft-intent";

function profileToUser(profile: UserProfile): User {
  return {
    id: profile.id,
    email: "",
    handle: profile.handle,
    name: profile.name,
    avatarUrl: profile.avatarUrl ?? undefined,
    onboarded: true,
    createdAt: "",
  };
}
function resolveChatDraftActors(
  groupId: string,
  me: Me,
  participantIds: string[] | undefined,
  payerId: string | undefined,
): { users: User[]; payerId: string } | null {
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

  const users = participantIds.map((userId) => {
    if (userId === me.id) return meToUser(me);
    const member = membersById.get(userId);
    return member ? profileToUser(member.user) : null;
  });
  if (users.some((user): user is null => user === null)) return null;
  return { users: users as User[], payerId };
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
  billStore: Pick<
    ReturnType<typeof useBillStore.getState>,
    "expense" | "createExpense" | "updateExpense"
  >,
  type: ExpenseType,
  pendingGroupId: string | null,
): void {
  const draft = billStore.expense;
  if (draft && draft.expenseType === type) {
    return;
  }

  if (type === "single_amount") {
    billStore.createExpense("", "single_amount");
    return;
  }
  billStore.createExpense("", "itemized", undefined, pendingGroupId ?? undefined);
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
  if (selectCreatePending(useBillStore.getState())) return;
  if (useBillStore.getState().expense !== null) {
    useBillStore.getState().reset();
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
    if (!modes.dm || !me || dmLoadedRef.current || selectCreatePending(useBillStore.getState())) return;
    dmLoadedRef.current = true;

    const snapshot = useAppStore.getState().groups[modes.dm.groupId];
    const counterpartyMember = snapshot?.members.find((m) => m.userId === modes.dm?.userId);
    if (!counterpartyMember) return;

    const counterparty = profileToUser(counterpartyMember.user);
    const billStore = useBillStore.getState();
    billStore.setCurrentUser(meToUser(me));
    onSetIsDmMode(true);

    if (modes.dm.type === "single_amount") {
      billStore.createExpenseFromDm(modes.dm.groupId, counterparty);
      billStore.updateExpense({ title: `Cobrança - ${counterpartyMember.user.name.split(" ")[0]}` });
      onSetBillType("single_amount");
      onSetStep("info");
    } else {
      billStore.createExpense("", "itemized", undefined, modes.dm.groupId);
      billStore.addParticipant(counterparty);
      onSetBillType("itemized");
      onSetStep("info");
    }
  }, [modes.dm, me, onSetIsDmMode, onSetBillType, onSetStep]);

  // Chat draft edit mode: consume ?groupId=<id>&title=<text>&amount=<cents>.
  useEffect(() => {
    if (!modes.chatDraft || !me || draftEditLoadedRef.current || selectCreatePending(useBillStore.getState())) return;
    draftEditLoadedRef.current = true;

    const chatDraft = modes.chatDraft;
    const explicitActors = chatDraft.participantIds !== undefined || chatDraft.payerId !== undefined;
    const actors = explicitActors
      ? resolveChatDraftActors(chatDraft.groupId, me, chatDraft.participantIds, chatDraft.payerId)
      : null;
    if (explicitActors && !actors) return;
    const billStore = useBillStore.getState();
    const currentUser = meToUser(me);
    billStore.setCurrentUser(currentUser);
    onSetIsDmMode(false);
    billStore.createExpense(
      chatDraft.title,
      chatDraft.expenseType,
      undefined,
      chatDraft.groupId,
    );
    billStore.updateExpense({ totalAmountInput: chatDraft.amountCents });
    onSetBillType(chatDraft.expenseType);

    if (actors) {
      for (const user of actors.users) {
        if (user.id !== currentUser.id) billStore.addParticipant(user);
      }
      if (chatDraft.expenseType === "single_amount") {
        // The chat message already named who splits and who paid, so the
        // draft opens with those actors applied.
        billStore.splitBillEqually(actors.users.map((user) => user.id));
        billStore.setPayerFull(actors.payerId);
      }
    } else {
      // No actor set in the URL: the draft opens with the group's accepted
      // members, the same as any other new bill for that group.
      const snapshot = useAppStore.getState().groups[chatDraft.groupId];
      for (const member of snapshot?.members ?? []) {
        if (member.userId === me.id || member.status !== "accepted") continue;
        billStore.addParticipant(profileToUser(member.user));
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
    if (!me || editLoadedForRef.current === editId || selectCreatePending(useBillStore.getState())) return;

    const hydrate = (detail: ExpenseDetail) => {
      editLoadedForRef.current = editId;
      const snapshot = useAppStore.getState().groups[detail.expense.groupId];
      const billStore = useBillStore.getState();
      billStore.setCurrentUser(meToUser(me));
      billStore.hydrateFromDetail(detail, snapshot?.members ?? []);

      const hydrated = useBillStore.getState();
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
    void refreshExpense(editId)
      .then(() => {
        if (!active) return;
        const detail = trustedDetail();
        if (detail) hydrate(detail);
      })
      .catch((e) => {
        if (!active) return;
        toast.error(ledgerErrorMessage(e));
      });
    return () => { active = false; };
  }, [modes.editExpenseId, me, editAttempt, onSetIsEditing, onSetBillType, onSetStep, onSetEditBase]);

  useEffect(() => {
    const groupIdParam = modes.entryGroupId;
    if (!groupIdParam || modes.dm || step === "type" || !me) return;
    if (useBillStore.getState().expense?.groupId) return;

    const snapshot = useAppStore.getState().groups[groupIdParam];
    if (!snapshot) return;

    onSetPendingGroupId(groupIdParam);
    const billStore = useBillStore.getState();
    billStore.setGroupSelection(groupIdParam);
    const hasOthers = billStore.participants.some((p) => p.id !== me.id);
    if (hasOthers) return;
    for (const member of snapshot.members) {
      if (member.userId === me.id || member.status !== "accepted") continue;
      billStore.addParticipant(profileToUser(member.user));
    }
  }, [step, modes.entryGroupId, modes.dm, me, onSetPendingGroupId]);

  useEffect(() => {
    const stepParam = modes.entryStep;
    if (!stepParam || voiceStepRef.current) return;
    if (stepParam !== "payer" && stepParam !== "participants") return;
    const storeState = useBillStore.getState();
    if (storeState.expense) {
      voiceStepRef.current = true;
      onSetBillType(storeState.expense.expenseType);
      onSetStep(stepParam);
    }
  }, [modes.entryStep, onSetBillType, onSetStep]);
}

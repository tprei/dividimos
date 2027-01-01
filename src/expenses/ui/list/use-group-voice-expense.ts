"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { GroupMember } from "@/groups/domain/group";
import { acceptedMembers } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";
import { voiceGuests } from "@/expenses/application/voice-people";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { draftSummary, hasMeaningfulDraft, UNTITLED_BILL } from "@/expenses/domain/draft-content";
import { useDraftStore } from "@/expenses/application/draft-store";
import { isSavedEdit } from "@/expenses/domain/expense-draft";
import { startBillFromVoice } from "@/expenses/ui/voice/start-bill-from-voice";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import { refuseWhileSavePending } from "@/expenses/ui/wizard/pending-create";
import { haptics } from "@/shared/device/haptics";
import { useAppStore } from "@/store/app-store";

interface GroupVoiceExpenseOptions {
  groupId: string;
  members: GroupMember[];
  user: Person | null;
}

export function useGroupVoiceExpense({ groupId, members, user }: GroupVoiceExpenseOptions) {
  const router = useRouter();
  const [showVoiceInput, setShowVoiceInput] = useState(false);
  const [voiceResult, setVoiceResult] = useState<SpokenExpense | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [pendingVoice, setPendingVoice] = useState<{
    result: SpokenExpense;
    resolvedParticipants: ResolvedParticipant[];
  } | null>(null);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [draftSnapshot, setDraftSnapshot] = useState<{
    title: string;
    itemCount: number;
    totalCents: number;
    isEdit: boolean;
  } | null>(null);

  const group = useAppStore((state) => state.groups[groupId]);
  const { voiceMembers, reviewPeople } = useMemo(() => {
    const people = acceptedMembers(members).map((member) => member.user);
    return {
      voiceMembers: people.map(({ handle, name }) => ({ handle, name })),
      reviewPeople: [...people, ...voiceGuests(group)],
    };
  }, [members, group]);

  const toggleVoiceInput = () => {
    haptics.selectionChanged();
    const next = !showVoiceInput;
    if (next && refuseWhileSavePending()) return;
    setShowVoiceInput(next);
    if (!next) setVoiceError(null);
  };

  const handleVoiceResult = useCallback((result: SpokenExpense) => {
    setVoiceResult(result);
    setVoiceError(null);
  }, []);

  const handleVoiceRecordStart = useCallback(() => {
    setVoiceResult(null);
    setVoiceError(null);
  }, []);

  const handleVoiceError = useCallback((message: string) => {
    setVoiceError(message);
  }, []);

  const commitVoiceExpense = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!user) return;
      startBillFromVoice(result, resolvedParticipants, { me: user, groupId });

      setVoiceResult(null);
      setShowVoiceInput(false);
      router.push(`/app/bill/new?groupId=${groupId}&resume=1`);
    },
    [user, groupId, router],
  );

  const handleVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!user || refuseWhileSavePending()) return;
      const liveStore = useDraftStore.getState();
      const isEdit = isSavedEdit(liveStore.expense);
      if (isEdit || hasMeaningfulDraft(liveStore, user.id)) {
        const summary = draftSummary(liveStore);
        setDraftSnapshot({ ...summary, title: summary.title ?? UNTITLED_BILL, isEdit });
        setPendingVoice({ result, resolvedParticipants });
        setDiscardDialogOpen(true);
        return;
      }
      commitVoiceExpense(result, resolvedParticipants);
    },
    [user, commitVoiceExpense],
  );

  const handleDiscardVoiceKeep = useCallback(() => {
    setPendingVoice(null);
    setDiscardDialogOpen(false);
    setDraftSnapshot(null);
  }, []);

  const handleDiscardVoiceConfirm = useCallback(() => {
    if (!pendingVoice) return;
    handleDiscardVoiceKeep();
    if (refuseWhileSavePending()) return;
    commitVoiceExpense(pendingVoice.result, pendingVoice.resolvedParticipants);
  }, [pendingVoice, commitVoiceExpense, handleDiscardVoiceKeep]);

  const handleVoiceCancel = useCallback(() => {
    setVoiceResult(null);
    setShowVoiceInput(false);
  }, []);

  return {
    showVoiceInput,
    voiceResult,
    voiceError,
    voiceMembers,
    reviewPeople,
    discardDialogOpen,
    draftSnapshot,
    toggleVoiceInput,
    handleVoiceResult,
    handleVoiceRecordStart,
    handleVoiceError,
    handleVoiceConfirm,
    handleVoiceCancel,
    handleDiscardVoiceConfirm,
    handleDiscardVoiceKeep,
  };
}

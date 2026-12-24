"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import type { GroupMember } from "@/groups/domain/group";
import { acceptedMembers } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { useDraftStore } from "@/expenses/application/draft-store";
import { writeDraftIntent } from "@/expenses/infrastructure/draft-intent-storage";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import { haptics } from "@/shared/device/haptics";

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
    isItemized: boolean;
  } | null>(null);

  const draftStore = useDraftStore(
    useShallow((s) => ({
      setCurrentUser: s.setCurrentUser,
      hydrateFromVoice: s.hydrateFromVoice,
      addParticipant: s.addParticipant,
      addGuest: s.addGuest,
    })),
  );

  const { voiceMembers, modalMembers } = useMemo(() => {
    const people = acceptedMembers(members).map((member) => member.user);
    return { voiceMembers: people.map(({ handle, name }) => ({ handle, name })), modalMembers: people };
  }, [members]);

  const toggleVoiceInput = () => {
    haptics.selectionChanged();
    const next = !showVoiceInput;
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
      draftStore.setCurrentUser(user);
      draftStore.hydrateFromVoice(result, groupId);

      for (const rp of resolvedParticipants) {
        if (rp.type === "member") {
          draftStore.addParticipant({
            id: rp.userId,
            handle: rp.handle,
            name: rp.name,
            avatarUrl: rp.avatarUrl ?? null,
            isBot: false,
          });
        } else {
          draftStore.addGuest(rp.name);
        }
      }

      writeDraftIntent({ kind: "create", draftKey: useDraftStore.getState().draftKey });
      setVoiceResult(null);
      setShowVoiceInput(false);
      router.push(`/app/bill/new?groupId=${groupId}&step=payer`);
    },
    [user, draftStore, groupId, router],
  );

  const handleVoiceConfirm = useCallback(
    (result: SpokenExpense, resolvedParticipants: ResolvedParticipant[]) => {
      if (!user) return;
      const liveStore = useDraftStore.getState();
      if (hasMeaningfulDraft(liveStore, user.id)) {
        setDraftSnapshot({
          title:
            liveStore.expense?.title ||
            (liveStore.expense?.expenseType === "itemized" ? "Nova conta" : "Conta sem título"),
          itemCount: liveStore.items.length,
          totalCents:
            liveStore.expense?.expenseType === "itemized"
              ? liveStore.getGrandTotal()
              : liveStore.totalAmountInput,
          isItemized: liveStore.expense?.expenseType === "itemized",
        });
        setPendingVoice({ result, resolvedParticipants });
        setDiscardDialogOpen(true);
        return;
      }
      commitVoiceExpense(result, resolvedParticipants);
    },
    [user, commitVoiceExpense],
  );

  const handleDiscardVoiceConfirm = useCallback(() => {
    if (!pendingVoice) return;
    commitVoiceExpense(pendingVoice.result, pendingVoice.resolvedParticipants);
    setPendingVoice(null);
    setDiscardDialogOpen(false);
    setDraftSnapshot(null);
  }, [pendingVoice, commitVoiceExpense]);

  const handleDiscardVoiceKeep = useCallback(() => {
    setPendingVoice(null);
    setDiscardDialogOpen(false);
    setDraftSnapshot(null);
  }, []);

  const handleVoiceCancel = useCallback(() => {
    setVoiceResult(null);
    setShowVoiceInput(false);
  }, []);

  return {
    showVoiceInput,
    voiceResult,
    voiceError,
    voiceMembers,
    modalMembers,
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

"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import type { GuestParticipant } from "@/ledger/domain/expense-record";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

interface GuestInviteTarget {
  guest: GuestParticipant;
  shareCents: number;
  expenseTitle: string;
  expenseId: string;
  billVersionNo: number;
}

/** Opens the invite of a guest who owes or is owed, from the expense that brought them in. */
export function useGuestInvite(guestId: string, expenseId: string | null) {
  const [inviteTarget, setInviteTarget] = useState<GuestInviteTarget | null>(
    null
  );
  const [inviting, setInviting] = useState(false);

  async function openInvite() {
    if (!expenseId || inviting) return;
    setInviting(true);
    try {
      await loadExpense(expenseId);
      const detail =
        useAppStore.getState().expenseDetails[expenseId];
      const participant = detail?.participants.find(
        (p) => p.kind === "guest" && p.guest?.id === guestId
      );
      if (!detail || !participant?.guest) {
        toast.error("Não foi possível abrir o convite");
        return;
      }
      setInviteTarget({
        guest: participant.guest,
        shareCents: participant.shareCents,
        expenseTitle: detail.current.title,
        expenseId,
        billVersionNo: detail.expense.currentVersionNo,
      });
    } catch (error) {
      toast.error(requestErrorMessage(error));
    } finally {
      setInviting(false);
    }
  }

  return { inviteTarget, inviting, openInvite, closeInvite: () => setInviteTarget(null) };
}

"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { loadExpense } from "@/expenses/application/load-expenses";
import type { ExpenseDetail, GuestParticipant } from "@/ledger/domain/expense-record";
import { currentSession } from "@/shared/backend/session";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

interface InviteTarget {
  guest: GuestParticipant;
  shareCents: number;
  expenseTitle: string;
  expenseId: string;
  billVersionNo: number;
}

/** The invite's props as the store holds the bill now. */
function inviteOf(detail: ExpenseDetail | undefined, guestId: string, expenseId: string): InviteTarget | null {
  const participant = detail?.participants.find((p) => p.guest?.id === guestId);
  if (!detail || !participant?.guest) return null;
  return {
    guest: participant.guest,
    shareCents: participant.shareCents,
    expenseTitle: detail.current.title,
    expenseId,
    billVersionNo: detail.expense.currentVersionNo,
  };
}

/** Opens the invite of a guest, from the expense that brought them in. */
export function useGuestInvite() {
  const [picked, setPicked] = useState<InviteTarget | null>(null);
  const [invitingGuestId, setInvitingGuestId] = useState<string | null>(null);
  // Only the latest request may open the dialog, so a slow earlier one never swaps the guest under a finger.
  const latestRef = useRef(0);
  const pendingGuestRef = useRef<string | null>(null);
  const detail = useAppStore((s) => (picked ? s.expenseDetails[picked.expenseId] : undefined));
  // Once a guest claims their place the bill lists their account, so the invite keeps who it was opened for.
  const inviteTarget = picked && (inviteOf(detail, picked.guest.id, picked.expenseId) ?? picked);

  async function openInvite(guestId: string, expenseId: string) {
    if (pendingGuestRef.current === guestId) return;
    pendingGuestRef.current = guestId;
    latestRef.current += 1;
    const request = latestRef.current;
    const session = currentSession();
    setInvitingGuestId(guestId);
    try {
      await loadExpense(expenseId);
      if (request !== latestRef.current || !session.isCurrent()) return;
      const target = inviteOf(useAppStore.getState().expenseDetails[expenseId], guestId, expenseId);
      if (target === null) toast.error("Não foi possível abrir o convite");
      else setPicked(target);
    } catch (error) {
      if (request === latestRef.current && session.isCurrent()) toast.error(requestErrorMessage(error));
    } finally {
      if (request === latestRef.current) {
        pendingGuestRef.current = null;
        setInvitingGuestId(null);
      }
    }
  }

  return { inviteTarget, invitingGuestId, openInvite, closeInvite: () => setPicked(null) };
}

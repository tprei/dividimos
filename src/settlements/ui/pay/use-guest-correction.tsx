"use client";

import { useRouter } from "next/navigation";
import { useState, type JSX } from "react";
import toast from "react-hot-toast";
import { loadGroup } from "@/groups/application/load-group";
import { shortNamesIn } from "@/groups/domain/event-names";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { correctPayments } from "@/settlements/application/correct-payments";
import { agreedCorrections, guestRefunds, guestSharesOf, receiverToAsk } from "@/settlements/domain/guest-refund";
import { personOf } from "@/settlements/domain/settlement-people";
import { GuestCorrectionDialog } from "@/settlements/ui/pay/guest-correction-dialog";
import { refundLinesOf, type RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export interface ChangedBill {
  groupId: string;
  expenseId: string;
  /** The bill as it will be saved. */
  payload: ExpensePayload;
  /**
   * Saves the bill and corrects these payments in one write. It tells the person itself when it could not, and only
   * fails with `refund_changed`, when somebody would get other money back than what they read here.
   */
  save: (corrections?: AgreedCorrections) => Promise<unknown>;
}

interface Question {
  lines: RefundLine[];
  agreed: AgreedCorrections;
  /** Somebody else who has to give money back before the bill can be saved. */
  waitsFor: { id: string; label: string } | null;
}

export interface GuestCorrection {
  /** Opens the question when the change leaves a guest with money to receive. Tells whether it did. */
  ask: (bill: ChangedBill) => boolean;
  correction: JSX.Element | null;
}

function questionFor({ groupId, expenseId, payload }: ChangedBill): Question | null {
  const { me, groups } = useAppStore.getState();
  const group = groups[groupId];
  if (!me || !group) return null;
  const changed = { expenseId, shares: guestSharesOf(payload) };
  const refunds = guestRefunds(group, me.id, changed);
  if (refunds.length === 0) return null;
  const names = shortNamesIn(group, me.id);
  const nameOf = (personId: string) => names.get(personId) ?? personOf(group, personId).name;
  const receiverId = receiverToAsk(refunds, me.id);
  return {
    lines: refundLinesOf(refunds, me.id, nameOf),
    agreed: agreedCorrections(refunds, me.id, changed),
    waitsFor: receiverId === undefined ? null : { id: receiverId, label: nameOf(receiverId) },
  };
}

/** Stops a changed bill while a guest has paid more than it leaves them owing, because nobody could pay them back. */
export function useGuestCorrection(): GuestCorrection {
  const router = useRouter();
  const [bill, setBill] = useState<ChangedBill | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function ask(changed: ChangedBill): boolean {
    const next = questionFor(changed);
    if (next === null) return false;
    haptics.error();
    setBill(changed);
    setQuestion(next);
    setPending(false);
    setError(null);
    setOpen(true);
    return true;
  }

  async function saveWith(changed: ChangedBill, agreed?: AgreedCorrections) {
    await changed.save(agreed);
    setOpen(false);
  }

  async function correctOwnPart(changed: ChangedBill, agreed: AgreedCorrections) {
    await correctPayments(changed.groupId, agreed);
    haptics.success();
    const next = questionFor(changed);
    if (next === null) await saveWith(changed);
    else setQuestion(next);
  }

  /** A bill or payment landed since the person read the numbers, so they read the new ones before anything is saved. */
  async function askAgain(changed: ChangedBill, message: string) {
    await loadGroup(changed.groupId).catch(() => undefined);
    const next = questionFor(changed);
    if (next !== null) {
      setQuestion(next);
      setError(message);
      return;
    }
    setOpen(false);
    toast.error(message);
  }

  async function confirm(changed: ChangedBill, { agreed, waitsFor }: Question) {
    setPending(true);
    setError(null);
    try {
      if (waitsFor === null) await saveWith(changed, agreed);
      else await correctOwnPart(changed, agreed);
    } catch (failure) {
      haptics.error();
      const message = requestErrorMessage(failure);
      if (failure instanceof RequestError && failure.code === "refund_changed") await askAgain(changed, message);
      else setError(message);
    }
    setPending(false);
  }

  if (bill === null || question === null) return { ask, correction: null };
  const { lines, waitsFor } = question;
  return {
    ask,
    correction: (
      <GuestCorrectionDialog
        open={open}
        lines={lines}
        waitsFor={waitsFor?.label}
        pending={pending}
        error={error}
        onConfirm={() => void confirm(bill, question)}
        onTalk={() => {
          if (waitsFor) router.push(`/app/conversations/${waitsFor.id}`);
        }}
        onCancel={() => setOpen(false)}
      />
    ),
  };
}

"use client";

import { useRouter } from "next/navigation";
import { useState, type JSX } from "react";
import toast from "react-hot-toast";
import { loadGroup } from "@/groups/application/load-group";
import { shortNamesIn } from "@/groups/domain/event-names";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { correctPayments } from "@/settlements/application/correct-payments";
import {
  agreedCorrections,
  guestRefunds,
  guestSharesOf,
  MAX_CORRECTED_PAYMENTS,
  receiverToAsk,
} from "@/settlements/domain/guest-refund";
import { personOf } from "@/settlements/domain/settlement-people";
import { GuestCorrectionDialog } from "@/settlements/ui/pay/guest-correction-dialog";
import { refundLinesOf, type RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { haptics } from "@/shared/device/haptics";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export interface ChangedBill {
  groupId: string;
  expenseId: string;
  /** The version the person started from. */
  versionNo: number | undefined;
  /** The bill as it will be saved. */
  header: ExpenseHeader;
  payload: ExpensePayload;
  /**
   * Saves the bill and corrects these payments in one write. It tells the person itself when it could not, and only
   * fails with `refund_changed`, when somebody would get other money back than what they read here.
   */
  save: (corrections?: AgreedCorrections) => Promise<unknown>;
  /** Tells the person that somebody saved another version meanwhile. */
  onOtherVersion: () => void;
}

/** The bill as it is at this moment. It changes by itself while the question is open, such as when a guest claims. */
type ReadBill = () => ChangedBill | null;

interface Question {
  bill: ChangedBill;
  readBill: ReadBill;
  lines: RefundLine[];
  agreed: AgreedCorrections;
  /** Somebody else who has to give money back before the bill can be saved. */
  waitsFor: { id: string; label: string } | null;
}

export interface GuestCorrection {
  /** Opens the question when the change leaves a guest with money to receive. Tells whether it did. */
  ask: (readBill: ReadBill) => boolean;
  correction: JSX.Element | null;
}

function questionFor(readBill: ReadBill): Question | null {
  const bill = readBill();
  const { me, groups } = useAppStore.getState();
  const group = bill ? groups[bill.groupId] : undefined;
  if (!bill || !me || !group) return null;
  const changed = { expenseId: bill.expenseId, shares: guestSharesOf(bill.payload) };
  const refunds = guestRefunds(group, me.id, changed);
  if (refunds.length === 0) return null;
  const names = shortNamesIn(group, me.id);
  const nameOf = (personId: string) => names.get(personId) ?? personOf(group, personId).name;
  const receiverId = receiverToAsk(refunds, me.id);
  return {
    bill,
    readBill,
    lines: refundLinesOf(refunds, me.id, nameOf),
    agreed: agreedCorrections(refunds, me.id, changed),
    waitsFor: receiverId === undefined ? null : { id: receiverId, label: nameOf(receiverId) },
  };
}

function assertSameBill({ bill, readBill }: Question): void {
  if (JSON.stringify(readBill()) !== JSON.stringify(bill)) throw new RequestError("refund_changed");
}

/** Stops a changed bill while a guest has paid more than it leaves them owing, because nobody could pay them back. */
export function useGuestCorrection(): GuestCorrection {
  const router = useRouter();
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function ask(readBill: ReadBill): boolean {
    const next = questionFor(readBill);
    if (next === null) return false;
    haptics.error();
    setQuestion(next);
    setPending(false);
    setError(null);
    setOpen(true);
    return true;
  }

  async function saveWith({ bill }: Question, agreed?: AgreedCorrections) {
    await bill.save(agreed);
    setOpen(false);
  }

  async function correctOwnPart(asked: Question) {
    const { groupId, expenseId, versionNo, onOtherVersion } = asked.bill;
    const outcome = await correctPayments(groupId, asked.agreed, { expenseId, versionNo });
    if (outcome === "bill_changed") {
      haptics.error();
      setOpen(false);
      onOtherVersion();
      return;
    }
    haptics.success();
    assertSameBill(asked);
    const next = questionFor(asked.readBill);
    if (next === null) await saveWith(asked);
    else setQuestion(next);
  }

  /** A bill, payment or claim landed since the person read the numbers, so they read the new ones before any write. */
  async function askAgain({ bill, readBill }: Question, message: string) {
    await loadGroup(bill.groupId).catch(() => undefined);
    const next = questionFor(readBill);
    if (next !== null) {
      setQuestion(next);
      setError(message);
      return;
    }
    setOpen(false);
    toast.error(message);
  }

  async function confirm(asked: Question) {
    setPending(true);
    setError(null);
    try {
      assertSameBill(asked);
      if (asked.waitsFor === null) await saveWith(asked, asked.agreed);
      else await correctOwnPart(asked);
    } catch (failure) {
      haptics.error();
      const message = requestErrorMessage(failure);
      if (failure instanceof RequestError && failure.code === "refund_changed") await askAgain(asked, message);
      else setError(message);
    }
    setPending(false);
  }

  if (question === null) return { ask, correction: null };
  const { lines, waitsFor, agreed } = question;
  return {
    ask,
    correction: (
      <GuestCorrectionDialog
        open={open}
        lines={lines}
        waitsFor={waitsFor?.label}
        tooMany={agreed.changes.length > MAX_CORRECTED_PAYMENTS}
        pending={pending}
        error={error}
        onConfirm={() => void confirm(question)}
        onTalk={() => {
          if (waitsFor) router.push(`/app/conversations/${waitsFor.id}`);
        }}
        onCancel={() => setOpen(false)}
      />
    ),
  };
}

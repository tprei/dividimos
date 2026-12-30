"use client";

import { useCallback, useState, type JSX } from "react";
import toast from "react-hot-toast";
import { shortNamesIn } from "@/groups/domain/event-names";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import { useMe } from "@/people/ui/use-me";
import { createGuestCorrections } from "@/settlements/application/correct-guest-payment";
import { guestRefunds, guestSharesOf, type GuestRefund } from "@/settlements/domain/guest-refund";
import { personOf } from "@/settlements/domain/settlement-people";
import { GuestCorrectionDialog } from "@/settlements/ui/pay/guest-correction-dialog";
import { correctionErrorMessage } from "@/settlements/ui/pay/guest-refund-copy";
import { haptics } from "@/shared/device/haptics";
import { useAppStore } from "@/store/app-store";

export interface ChangedBill {
  groupId: string;
  expenseId: string;
  payload: ExpensePayload;
}

interface Question {
  groupId: string;
  refunds: GuestRefund[];
  answer: (goOn: boolean) => void;
}

/**
 * Stops a changed bill while a guest has paid more than it leaves them owing, which the ledger refuses.
 * Render `guestCorrectionDialog` once.
 */
export function useGuestCorrection(): {
  /** Asks when it has to, corrects the payments and tells whether the bill can be saved. */
  settleGuests: (bill: ChangedBill) => Promise<boolean>;
  guestCorrectionDialog: JSX.Element | null;
} {
  const me = useMe();
  const meId = me?.id;
  const [corrections] = useState(createGuestCorrections);
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshot = useAppStore((state) => (question ? state.groups[question.groupId] : undefined));

  const settleGuests = useCallback(async ({ groupId, expenseId, payload }: ChangedBill): Promise<boolean> => {
    if (meId === undefined) return true;
    if (corrections.missingCents() > 0) {
      try {
        await corrections.run({ groupId, receiverId: meId, refunds: [] });
      } catch (cause) {
        toast.error(correctionErrorMessage(cause, corrections.missingCents()));
        return false;
      }
    }
    const group = useAppStore.getState().groups[groupId];
    const refunds = group ? guestRefunds(group, meId, { expenseId, shares: guestSharesOf(payload) }) : [];
    if (refunds.length === 0) return true;
    haptics.error();
    const { promise, resolve } = Promise.withResolvers<boolean>();
    setQuestion({ groupId, refunds, answer: resolve });
    setError(null);
    setOpen(true);
    return promise;
  }, [corrections, meId]);

  if (question === null || meId === undefined) return { settleGuests, guestCorrectionDialog: null };

  const { groupId, refunds, answer } = question;
  const finish = (goOn: boolean) => {
    setOpen(false);
    answer(goOn);
  };
  const correct = async () => {
    setCorrecting(true);
    setError(null);
    try {
      await corrections.run({ groupId, receiverId: meId, refunds });
      finish(true);
    } catch (cause) {
      haptics.error();
      setError(correctionErrorMessage(cause, corrections.missingCents()));
    } finally {
      setCorrecting(false);
    }
  };
  const names = shortNamesIn(snapshot, meId);

  return {
    settleGuests,
    guestCorrectionDialog: (
      <GuestCorrectionDialog
        open={open}
        refunds={refunds}
        viewerId={meId}
        nameOf={(personId) => names.get(personId) ?? personOf(snapshot, personId).name}
        correcting={correcting}
        error={error}
        onCorrect={() => void correct()}
        onCancel={() => finish(false)}
      />
    ),
  };
}

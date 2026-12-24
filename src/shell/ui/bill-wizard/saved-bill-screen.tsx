"use client";

import { useState } from "react";
import { GuestInviteDialog } from "@/expenses/ui/detail/guest-invite-dialog";
import { useExpenseLoad } from "@/expenses/ui/detail/use-expense-load";
import { SavedBillView } from "@/expenses/ui/wizard/saved-bill-view";
import type { SavedBill, SavedGuest } from "@/expenses/ui/wizard/use-wizard-submit";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";

export interface SavedBillScreenProps {
  bill: SavedBill;
  isEditing: boolean;
  onStartAnother: () => void;
  onClose: () => void;
}

export function SavedBillScreen({ bill, isEditing, onStartAnother, onClose }: SavedBillScreenProps) {
  if (bill.guests.length === 0) {
    return <SavedBillView bill={bill} isEditing={isEditing} links={null} onClose={onClose} />;
  }
  return <SavedWithGuests bill={bill} onStartAnother={onStartAnother} onClose={onClose} />;
}

function SavedWithGuests({ bill, onStartAnother, onClose }: Omit<SavedBillScreenProps, "isEditing">) {
  const detail = useAppStore((state) => state.expenseDetails[bill.expenseId] ?? null);
  const read = useAppStore((state) => state.reads[expenseReadKey(bill.expenseId)] ?? IDLE_READ);
  const { retrying, retry } = useExpenseLoad(bill.expenseId);
  const [asked, setAsked] = useState<SavedGuest | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const guests = new Map(
    detail?.participants.flatMap(({ participantIndex, guest }) => (guest ? [[participantIndex, guest] as const] : [])),
  );
  const guest = asked ? (guests.get(asked.participantIndex) ?? null) : null;
  const loadError =
    detail === null && read.status === "error" && !retrying ? requestErrorMessage(new RequestError(read.code)) : null;

  return (
    <>
      <SavedBillView
        bill={bill}
        isEditing={false}
        onClose={onClose}
        links={{
          guestIds: new Map([...guests].map(([participantIndex, { id }]) => [participantIndex, id])),
          pendingIndex: linkOpen && guest === null ? (asked?.participantIndex ?? null) : null,
          loadError,
          onRetry: () => retry(null),
          onSend: (next) => {
            setAsked(next);
            setLinkOpen(true);
          },
          onStartAnother,
        }}
      />
      {detail && guest && asked && (
        <GuestInviteDialog
          key={guest.id}
          open={linkOpen}
          onOpenChange={setLinkOpen}
          guest={guest}
          shareCents={asked.shareCents}
          expenseTitle={bill.title}
          expenseId={bill.expenseId}
          billVersionNo={detail.expense.currentVersionNo}
          groupId={detail.expense.groupId}
          phone={asked.phone ?? undefined}
          issueOnOpen
        />
      )}
    </>
  );
}

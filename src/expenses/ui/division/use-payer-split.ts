"use client";

import { useEffect, useMemo, useState } from "react";
import { evenSplitBalance } from "@/expenses/domain/split-balance";
import type { DraftPayer } from "@/expenses/domain/expense-draft";
import { useSplitDraft, type SplitDraftSeed } from "./use-split-draft";

type PaidAmount = Pick<DraftPayer, "userId" | "amountCents">;

/**
 * Reopens who paid: nobody yet means the viewer paid it all; an even split
 * reopens as "Igual", anything else as amounts. People without cents were
 * chosen while the bill had no total.
 */
function payerSeed(payers: readonly PaidAmount[], fallbackId: string): SplitDraftSeed {
  const paying = payers.filter((payer) => payer.amountCents > 0);
  if (paying.length === 0) {
    return { mode: "equal", included: payers.length > 0 ? payers.map((payer) => payer.userId) : [fallbackId] };
  }
  const included = paying.map((payer) => payer.userId);
  const total = paying.reduce((sum, payer) => sum + payer.amountCents, 0);
  const even = evenSplitBalance(total, included);
  const centsById: Record<string, number> = {};
  for (const payer of paying) centsById[payer.userId] = payer.amountCents;
  if (paying.every((payer) => even.shares[payer.userId] === payer.amountCents)) {
    return { mode: "equal", included, keptCentsById: centsById };
  }
  return { mode: "fixed", included, centsById, keptCentsById: centsById };
}

export interface PayerStoreActions {
  setPayerFull: (userId: string) => unknown;
  splitPaymentEqually: (userIds: string[]) => unknown;
  setPayerAmount: (userId: string, amountCents: number) => unknown;
  removePayerEntry: (userId: string) => void;
}

/**
 * Who paid, edited with the same balancing as the consumption split and
 * written to the bill store as exact centavos on every change. Percentages
 * reach the store through the same basis-point allocation the store uses.
 * While there is no total, the store keeps what each person's part weighs.
 * With a single account holder there is nothing to choose: `soleId` is set,
 * they pay the whole total, and the draft reads as that alone.
 */
export function usePayerSplit({
  participantIds,
  totalCents,
  initialPayers,
  fallbackId,
  actions,
}: {
  participantIds: readonly string[];
  totalCents: number;
  initialPayers: () => readonly PaidAmount[];
  fallbackId: string;
  actions: PayerStoreActions;
}) {
  const editor = useSplitDraft({
    peopleIds: participantIds,
    totalCents,
    includeNewcomers: false,
    seed: () => payerSeed(initialPayers(), fallbackId),
  });
  const { draft, centsById, heldAmounts, kept } = editor;
  const { setPayerFull, splitPaymentEqually, setPayerAmount, removePayerEntry } = actions;
  const soleId = participantIds.length === 1 ? participantIds[0] : null;

  // While one person is the only possible payer the store holds "they paid it
  // all" but the draft may be empty (whoever was picked has left). When a
  // second account holder joins, start the draft from that same payer so the
  // screen and the store agree instead of the screen asking again.
  const [seenSoleId, setSeenSoleId] = useState(soleId);
  if (seenSoleId !== soleId) {
    setSeenSoleId(soleId);
    if (seenSoleId !== null && soleId === null && draft.included.length === 0 && participantIds.includes(seenSoleId)) {
      editor.toggle(seenSoleId);
    }
  }

  useEffect(() => {
    if (kept) return;
    if (soleId !== null) {
      if (totalCents > 0) setPayerFull(soleId);
      return;
    }
    if (draft.included.length === 0) return;
    const weights = draft.mode === "percentage" ? draft.percent.shares : heldAmounts;
    const parts = totalCents > 0 ? centsById : weights;
    if (draft.mode === "equal" || draft.included.every((id) => !parts[id])) {
      if (draft.included.length === 1) setPayerFull(draft.included[0]);
      else splitPaymentEqually([...draft.included]);
      return;
    }
    for (const id of participantIds) {
      const part = parts[id] ?? 0;
      if (part > 0) setPayerAmount(id, part);
      else removePayerEntry(id);
    }
  }, [
    centsById,
    draft,
    heldAmounts,
    kept,
    participantIds,
    removePayerEntry,
    setPayerAmount,
    setPayerFull,
    soleId,
    splitPaymentEqually,
    totalCents,
  ]);

  const sole = useMemo(
    () =>
      soleId === null
        ? null
        : {
            draft: { ...draft, mode: "equal" as const, included: [soleId] },
            centsById: { [soleId]: totalCents },
          },
    [draft, soleId, totalCents],
  );

  if (sole === null) return { ...editor, soleId };
  return { ...editor, ...sole, soleId, remainderCents: 0, completable: {}, canSplitEvenly: false };
}

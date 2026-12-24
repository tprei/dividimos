"use client";

import { useState } from "react";
import {
  evenShareTexts,
  parseShareText,
  shareText,
  type AuthoredMethod,
  type ShareTexts,
} from "@/expenses/domain/authored-shares";
import {
  centsText,
  computeDivision,
  FULL_PERCENT_BASIS_POINTS,
  percentText,
  previewDivision,
  type ItemDivisionValue,
} from "@/expenses/domain/item-division";
import type { DivisionMethod } from "@/ledger/domain/expense-record";

type ItemDivisionInput = { itemCents: number; participantIds: string[]; value: ItemDivisionValue | null };

function savedTexts(value: ItemDivisionValue | null): Record<AuthoredMethod, ShareTexts> {
  const percentage: ShareTexts = {};
  const fixed: ShareTexts = {};
  for (const share of value?.shares ?? []) {
    if (share.basisPoints !== undefined) percentage[share.participantId] = percentText(share.basisPoints);
    fixed[share.participantId] = centsText(share.cents);
  }
  return { percentage, fixed };
}

/** The division of one item while it is edited, in the three ways of dividing. */
export function useItemDivisionDraft({ itemCents, participantIds, value }: ItemDivisionInput) {
  const [mode, setMode] = useState<DivisionMethod>(value?.mode ?? "equal");
  const [rawSelectedIds, setSelectedIds] = useState<string[]>(() => {
    const saved = new Set(value?.shares.map((share) => share.participantId));
    return participantIds.filter((id) => saved.has(id));
  });
  const [lastTouchedId, setLastTouchedId] = useState<string | null>(null);
  const [typedTexts, setTypedTexts] = useState(() => savedTexts(value));

  const selectedIds = rawSelectedIds.filter((id) => participantIds.includes(id));
  const seedIds = selectedIds.length > 0 ? selectedIds : participantIds;
  const textsFor = (method: AuthoredMethod): ShareTexts => {
    const even = evenShareTexts(method, participantIds, seedIds, itemCents);
    return Object.fromEntries(participantIds.map((id) => [id, typedTexts[method][id] ?? even[id]]));
  };
  const texts = { percentage: textsFor("percentage"), fixed: textsFor("fixed") };

  const parsedShare = (id: string) => (mode === "equal" ? null : parseShareText(mode, texts[mode][id]));
  const amountOf = (id: string) => parsedShare(id) ?? 0;
  const includedIds =
    mode === "equal" ? selectedIds : participantIds.filter((id) => parsedShare(id) !== 0);

  const division = computeDivision(itemCents, mode, includedIds, texts.percentage, texts.fixed);
  // Presentation only: rows preview their authored values before the division closes.
  const preview = previewDivision(
    itemCents,
    mode,
    mode === "equal" ? includedIds : participantIds,
    texts.percentage,
    texts.fixed,
    division,
  );
  const authoredTotal = participantIds.reduce((sum, id) => sum + amountOf(id), 0);
  const fullAmount = mode === "percentage" ? FULL_PERCENT_BASIS_POINTS : itemCents;

  function select(ids: string[]) {
    setSelectedIds(ids);
    if (mode === "equal") return;
    setTypedTexts((current) => ({ ...current, [mode]: evenShareTexts(mode, participantIds, ids, itemCents) }));
  }

  function setText(id: string, text: string) {
    if (mode === "equal") return;
    setTypedTexts((current) => ({ ...current, [mode]: { ...current[mode], [id]: text } }));
  }

  return {
    mode,
    setMode,
    includedIds,
    division,
    draft: division.ok
      ? {
          mode,
          shares: includedIds.map((id) => ({
            participantId: id,
            cents: division.centsById[id],
            ...(division.basisPointsById ? { basisPoints: division.basisPointsById[id] } : {}),
          })),
        }
      : null,
    /** Null only while the person's own field cannot be read. */
    shareCentsOf: (id: string): number | null => {
      if (mode === "equal" && !includedIds.includes(id)) return 0;
      return (mode === "equal" && division.ok ? division.centsById[id] : preview.centsById[id]) ?? null;
    },
    amountOf,
    textOf: (id: string): string | null => (mode === "equal" ? null : texts[mode][id]),
    setText,
    setAmount: (id: string, amount: number) => {
      if (mode !== "equal") setText(id, shareText(mode, amount));
    },
    remainingAmount: Math.max(0, fullAmount - authoredTotal),
    /** The person whose row shows the quick amounts: the last one edited. */
    helpersTargetId:
      lastTouchedId !== null && participantIds.includes(lastTouchedId) ? lastTouchedId : (participantIds[0] ?? null),
    touch: setLastTouchedId,
    toggle: (id: string) =>
      setSelectedIds((ids) =>
        ids.includes(id)
          ? ids.filter((other) => other !== id)
          : participantIds.filter((member) => member === id || ids.includes(member)),
      ),
    selectAll: () => select([...participantIds]),
    selectNone: () => select([]),
  };
}

export type ItemDivisionDraft = ReturnType<typeof useItemDivisionDraft>;

"use client";

import { useEffect, useMemo, useRef } from "react";
import { equalDivision, type ItemDivisionValue } from "@/expenses/domain/item-division";
import { SplitEditor, type SplitPerson } from "./split-editor";
import { useSplitDraft, type SplitDraft, type SplitDraftSeed } from "./use-split-draft";

function divisionSeed(value: ItemDivisionValue | null): SplitDraftSeed {
  if (value === null) return { mode: "equal", included: [] };
  const basisPointsById: Record<string, number> = {};
  const centsById: Record<string, number> = {};
  for (const { participantId, cents, basisPoints } of value.shares) {
    centsById[participantId] = cents;
    if (basisPoints !== undefined) basisPointsById[participantId] = basisPoints;
  }
  return {
    mode: value.mode,
    included: value.shares.map((share) => share.participantId),
    ...(value.mode === "percentage" ? { basisPointsById } : {}),
    ...(value.mode === "fixed" ? { centsById } : {}),
  };
}

/** Null when nobody is in. A typed zero means the person is out. */
function divisionOf(
  draft: SplitDraft,
  centsById: Record<string, number>,
  itemCents: number,
  centsBefore: number,
): ItemDivisionValue | null {
  if (draft.included.length === 0) return null;
  if (draft.mode === "equal") return equalDivision(draft.included, itemCents, centsBefore);
  const authored = draft.mode === "percentage" ? draft.percent.shares : draft.fixed.shares;
  return {
    mode: draft.mode,
    shares: draft.included
      .filter((id) => authored[id] > 0)
      .map((participantId) => ({
        participantId,
        cents: centsById[participantId] ?? 0,
        ...(draft.mode === "percentage" ? { basisPoints: authored[participantId] } : {}),
      })),
  };
}

export interface ItemDivisionEditorProps {
  itemName: string;
  itemCents: number;
  /** What the lines above this item add up to, which decides who takes its leftover cents. */
  centsBefore?: number;
  people: readonly SplitPerson[];
  value: ItemDivisionValue | null;
  /** Every change is handed over at once. Null means nobody has the item anymore. */
  onChange: (value: ItemDivisionValue | null) => void;
}

/** Who shares one item and how, with the same controls as the rest of the bill. */
export function ItemDivisionEditor({
  itemName,
  itemCents,
  centsBefore = 0,
  people,
  value,
  onChange,
}: ItemDivisionEditorProps) {
  const peopleIds = useMemo(() => people.map((person) => person.id), [people]);
  const split = useSplitDraft({
    peopleIds,
    totalCents: itemCents,
    centsBefore,
    includeNewcomers: false,
    seed: () => divisionSeed(value),
  });
  const { draft, centsById } = split;
  const division = useMemo(
    () => divisionOf(draft, centsById, itemCents, centsBefore),
    [draft, centsById, itemCents, centsBefore],
  );
  const handedOver = useRef(division);
  useEffect(() => {
    if (JSON.stringify(handedOver.current) === JSON.stringify(division)) return;
    handedOver.current = division;
    onChange(division);
  }, [division, onChange]);

  return (
    <SplitEditor
      label={`Quem consumiu ${itemName}`}
      people={people}
      mode={draft.mode}
      onModeChange={split.setMode}
      included={draft.included}
      onToggle={split.toggle}
      basisPointsById={draft.percent.shares}
      centsById={centsById}
      onShareChange={split.setShare}
      completable={split.completable}
      onComplete={split.complete}
      onSplitEvenly={split.canSplitEvenly ? split.splitEvenly : null}
      onIncludeAll={draft.included.length < people.length ? split.includeAll : null}
      emptyText="Escolha quem consumiu."
      shareVerb="consumiu"
      remainderCents={split.remainderCents}
      outText="fora"
    />
  );
}

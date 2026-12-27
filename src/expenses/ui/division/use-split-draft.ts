"use client";

import type { DivisionMethod } from "@/ledger/domain/expense-record";
import { useMemo, useRef, useState } from "react";
import { allocateByBasisPoints } from "@/shared/kernel/allocation";
import { percentagesOfParts } from "@/expenses/domain/edit-bill-split";
import { FULL_PERCENT_BASIS_POINTS } from "@/expenses/domain/item-division";
import {
  completableShare,
  completeSplitShare,
  evenSplitBalance,
  setSplitShare,
  splitBalanceAtTotal,
  splitBalanceFromShares,
  withSplitPeople,
  type SplitBalance,
} from "@/expenses/domain/split-balance";
import type { ShareGesture } from "./share-slider";

export interface SplitDraft {
  mode: DivisionMethod;
  /** Who takes part, in the order the people were given. */
  included: readonly string[];
  /** Basis points over `included`; always sums to 10_000. */
  percent: SplitBalance;
  /** Centavos over `included`; always sums to the total. */
  fixed: SplitBalance;
}

export interface SplitDraftSeed {
  mode: DivisionMethod;
  included: readonly string[];
  basisPointsById?: Readonly<Record<string, number>>;
  centsById?: Readonly<Record<string, number>>;
  keptCentsById?: Readonly<Record<string, number>>;
}

export interface SplitDraftControls {
  draft: SplitDraft;
  kept: boolean;
  centsById: Record<string, number>;
  /** Total minus what the shares add up to. */
  remainderCents: number;
  canSplitEvenly: boolean;
  /** Units (basis points or centavos) each person would gain with "Completar". */
  completable: Record<string, number>;
  /** Amounts in the total they were given for. They stand for each part while there is no total. */
  heldAmounts: Readonly<Record<string, number>>;
  setMode: (mode: DivisionMethod) => void;
  toggle: (id: string) => void;
  /** Takes part alone, whoever was in before. */
  only: (id: string) => void;
  /** Brings in everybody who is out. */
  includeAll: () => void;
  setShare: (id: string, value: number, gesture?: ShareGesture) => void;
  complete: (id: string) => void;
  splitEvenly: () => void;
}

function inOrder(peopleIds: readonly string[], ids: Iterable<string>): string[] {
  const wanted = new Set(ids);
  return peopleIds.filter((id) => wanted.has(id));
}

/** Centavos each included person ends up with under the draft's mode. */
function splitDraftCents(draft: SplitDraft, totalCents: number): Record<string, number> {
  if (draft.mode === "fixed") return { ...draft.fixed.shares };
  if (draft.mode === "equal") return { ...evenSplitBalance(totalCents, draft.included).shares };
  const cents: Record<string, number> = {};
  if (draft.included.length === 0) return cents;
  const allocated = allocateByBasisPoints(
    totalCents,
    draft.included.map((id) => draft.percent.shares[id]),
  );
  if (!allocated.ok) return cents;
  draft.included.forEach((id, index) => {
    cents[id] = allocated.value[index];
  });
  return cents;
}

/** Amounts typed for people keep the total they were typed for, and the draft scales them to the one it has now. */
function seedAmounts(
  included: readonly string[],
  centsById: Readonly<Record<string, number>>,
  totalCents: number,
): SplitBalance {
  const givenCents = included.reduce((sum, id) => sum + (centsById[id] ?? 0), 0);
  const given = splitBalanceFromShares(givenCents, included, centsById);
  return given.setByUser.length > 0 ? given : evenSplitBalance(totalCents, included);
}

function seedDraft(
  peopleIds: readonly string[],
  totalCents: number,
  seed: SplitDraftSeed,
): SplitDraft {
  const included = inOrder(peopleIds, seed.included);
  return {
    mode: seed.mode,
    included,
    percent: seed.basisPointsById
      ? splitBalanceFromShares(FULL_PERCENT_BASIS_POINTS, included, seed.basisPointsById)
      : evenSplitBalance(FULL_PERCENT_BASIS_POINTS, included),
    fixed: seed.centsById
      ? seedAmounts(included, seed.centsById, totalCents)
      : evenSplitBalance(totalCents, included),
  };
}

function withPeople(draft: SplitDraft, included: string[]): SplitDraft {
  return {
    ...draft,
    included,
    percent: withSplitPeople(draft.percent, included),
    fixed: withSplitPeople(draft.fixed, included),
  };
}

function seedState(peopleIds: readonly string[], totalCents: number, seed: SplitDraftSeed) {
  const draft = seedDraft(peopleIds, totalCents, seed);
  const held = seed.keptCentsById;
  const sum = draft.included.reduce((total, id) => total + (held?.[id] ?? 0), 0);
  const kept =
    held && draft.included.length > 0 && sum === totalCents ? { draft, centsById: { ...held } } : null;
  return { draft, kept };
}

/**
 * Holds one split while it is being edited: who takes part, the mode, and
 * the balanced shares for percent and amount modes. Newcomers join the split
 * only when `includeNewcomers` is set (consumption), not for payers.
 */
export function useSplitDraft({
  peopleIds,
  totalCents,
  seed,
  includeNewcomers,
}: {
  peopleIds: readonly string[];
  totalCents: number;
  seed: () => SplitDraftSeed;
  includeNewcomers: boolean;
}): SplitDraftControls {
  const [seeded] = useState(() => seedState(peopleIds, totalCents, seed()));
  const [base, setDraft] = useState(seeded.draft);
  const [keptSeed, setKeptSeed] = useState(seeded.kept);
  const [seenPeople, setSeenPeople] = useState(peopleIds);
  const [seenTotal, setSeenTotal] = useState(totalCents);
  const draft = useMemo(
    () => ({ ...base, fixed: splitBalanceAtTotal(base.fixed, totalCents) }),
    [base, totalCents],
  );

  if (seenPeople !== peopleIds || seenTotal !== totalCents) {
    const peopleChanged = seenPeople.join("|") !== peopleIds.join("|");
    setSeenPeople(peopleIds);
    setSeenTotal(totalCents);
    if (seenTotal !== totalCents) setKeptSeed(null);
    if (peopleChanged) {
      const stayed = draft.included.filter((id) => peopleIds.includes(id));
      const joined = includeNewcomers ? peopleIds.filter((id) => !seenPeople.includes(id)) : [];
      setDraft(withPeople(totalCents === 0 ? base : draft, inOrder(peopleIds, [...stayed, ...joined])));
    }
  }

  const kept = keptSeed?.draft === base ? keptSeed : null;
  const centsById = useMemo(
    () => kept?.centsById ?? splitDraftCents(draft, totalCents),
    [kept, draft, totalCents],
  );

  const setMode = (mode: DivisionMethod) => {
    if (mode === draft.mode) return;
    if (mode === "fixed") {
      setDraft({ ...draft, mode, fixed: splitBalanceFromShares(totalCents, draft.included, centsById) });
      return;
    }
    if (mode === "percentage" && draft.mode === "fixed") {
      const centsByPercent = splitDraftCents({ ...draft, mode }, totalCents);
      const percentages = draft.included.every((id) => centsByPercent[id] === centsById[id])
        ? null
        : percentagesOfParts(draft.included.map((id) => centsById[id] ?? 0));
      if (percentages) {
        const basisPoints: Record<string, number> = {};
        draft.included.forEach((id, index) => {
          basisPoints[id] = percentages[index];
        });
        setDraft({
          ...draft,
          mode,
          percent: splitBalanceFromShares(FULL_PERCENT_BASIS_POINTS, draft.included, basisPoints),
        });
        return;
      }
    }
    setDraft({ ...draft, mode });
  };

  const toggle = (id: string) => {
    const included = draft.included.includes(id)
      ? draft.included.filter((other) => other !== id)
      : inOrder(peopleIds, [...draft.included, id]);
    setDraft(withPeople(draft, included));
  };

  const only = (id: string) => setDraft(withPeople({ ...draft, mode: "equal" }, [id]));
  const includeAll = () => setDraft(withPeople(draft, [...peopleIds]));

  // Values given to one person in a row, dragged or typed digit by digit, all apply to the shares as
  // they stood before the first, so going too far and coming back hands back what the others lent.
  const run = useRef<{ id: string; gesture: ShareGesture; before: SplitBalance; after: SplitBalance } | null>(null);

  const setShare = (id: string, value: number, gesture: ShareGesture = "set") => {
    if (draft.mode !== "percentage" && draft.mode !== "fixed") return;
    if (gesture === "end") {
      run.current = null;
      return;
    }
    const current = draft.mode === "percentage" ? draft.percent : draft.fixed;
    const held = run.current;
    const continues = held?.id === id && held.gesture === gesture && held.after === current;
    const before = continues ? held.before : current;
    const after = setSplitShare(before, id, value);
    run.current = { id, gesture, before, after };
    setDraft(draft.mode === "percentage" ? { ...draft, percent: after } : { ...draft, fixed: after });
  };

  const complete = (id: string) => {
    if (draft.mode === "percentage") setDraft({ ...draft, percent: completeSplitShare(draft.percent, id) });
    if (draft.mode === "fixed") setDraft({ ...draft, fixed: completeSplitShare(draft.fixed, id) });
  };

  const splitEvenly = () => {
    setDraft({
      ...draft,
      percent: evenSplitBalance(FULL_PERCENT_BASIS_POINTS, draft.included),
      fixed: evenSplitBalance(totalCents, draft.included),
    });
  };

  const shownBalance = draft.mode === "percentage" ? draft.percent : draft.mode === "fixed" ? draft.fixed : null;
  const completable: Record<string, number> = {};
  if (shownBalance) {
    for (const id of draft.included) {
      const extra = completableShare(shownBalance, id);
      if (extra === 0) continue;
      // In percent mode a sliver of a basis point can round to the same centavos;
      // offering it would be a button that changes nothing.
      if (draft.mode === "percentage") {
        const completed = splitDraftCents({ ...draft, percent: completeSplitShare(draft.percent, id) }, totalCents);
        if (completed[id] === centsById[id]) continue;
      }
      completable[id] = extra;
    }
  }
  const remainderCents =
    draft.included.length === 0
      ? 0
      : totalCents - draft.included.reduce((sum, id) => sum + (centsById[id] ?? 0), 0);

  return {
    draft,
    kept: kept !== null,
    centsById,
    remainderCents,
    canSplitEvenly: shownBalance !== null && shownBalance.setByUser.length > 0,
    completable,
    heldAmounts: base.fixed.shares,
    setMode,
    toggle,
    only,
    includeAll,
    setShare,
    complete,
    splitEvenly,
  };
}

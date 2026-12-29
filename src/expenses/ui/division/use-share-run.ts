"use client";

import { useRef } from "react";
import { setSplitShare, type SplitBalance } from "@/expenses/domain/split-balance";
import type { ShareGesture } from "./share-slider";

interface ShareRun {
  id: string;
  gesture: ShareGesture;
  before: SplitBalance;
  after: SplitBalance;
}

/**
 * Values given to one person in a row, dragged or typed digit by digit, all apply to the shares as
 * they stood before the first, so going too far and coming back hands back what the others lent.
 */
export function useShareRun() {
  const run = useRef<ShareRun | null>(null);
  return (current: SplitBalance, id: string, value: number, gesture: ShareGesture): SplitBalance | null => {
    if (gesture === "end") {
      run.current = null;
      return null;
    }
    const held = run.current;
    const continues = held?.id === id && held.gesture === gesture && held.after === current;
    const before = continues ? held.before : current;
    const after = setSplitShare(before, id, value);
    run.current = { id, gesture, before, after };
    return after;
  };
}

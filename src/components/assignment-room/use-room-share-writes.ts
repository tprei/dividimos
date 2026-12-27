import { useCallback, useRef, useState } from "react";
import { changedShares } from "@/lib/assignment-room-split";
import type { AssignmentItemShare, AssignmentRoomClaim } from "@/types/assignment-room";

/** Sends one change to the server; resolves to the item's new revision, or null when it was refused. */
export type WriteShares = (itemId: string, changes: AssignmentItemShare[], expectedItemRevision: number) => Promise<number | null>;

interface Queued {
  shares: AssignmentItemShare[];
}

/**
 * Shows a tap at once and saves it behind. Taps on an item that is still
 * saving are kept, and only the latest one is sent next.
 */
export function useRoomShareWrites(claims: readonly AssignmentRoomClaim[], write: WriteShares) {
  const [optimistic, setOptimistic] = useState<Record<string, AssignmentItemShare[]>>({});
  const queue = useRef(new Map<string, Queued>());

  const save = useCallback(async (itemId: string, shares: AssignmentItemShare[], revision: number): Promise<boolean> => {
    setOptimistic((current) => ({ ...current, [itemId]: shares }));
    const waiting = queue.current.get(itemId);
    if (waiting) {
      waiting.shares = shares;
      return true;
    }
    const entry: Queued = { shares };
    queue.current.set(itemId, entry);
    let base = claims.filter((claim) => claim.itemId === itemId).map(({ participantId, ticks }) => ({ participantId, ticks }));
    let expected = revision;
    let ok = true;
    try {
      let sent: AssignmentItemShare[] | null = null;
      while (ok && sent !== entry.shares) {
        sent = entry.shares;
        const changes = changedShares(base, sent);
        if (changes.length === 0) continue;
        const next = await write(itemId, changes, expected);
        ok = next !== null;
        if (next !== null) {
          expected = next;
          base = sent;
        }
      }
    } finally {
      queue.current.delete(itemId);
      setOptimistic((current) => {
        const next = { ...current };
        delete next[itemId];
        return next;
      });
    }
    return ok;
  }, [claims, write]);

  return { optimistic, saving: Object.keys(optimistic).length > 0, save };
}

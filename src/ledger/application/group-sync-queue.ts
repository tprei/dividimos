import type { CachedGroupLedger } from "@/ledger/domain/fold";
import { currentSession } from "@/shared/backend/session";

/** A synced ledger, and the version its own answers showed it is complete through. */
export type GroupLedgerSync = { ledger: CachedGroupLedger; reachedSeq: number };

type GroupSync = { entry: Promise<GroupLedgerSync>; asked: { lastAt: number } };

const groupSyncsInFlight = new Map<string, GroupSync>();
let clock = 0;

function nextTick(): number {
  clock += 1;
  return clock;
}

export function queueGroupSync(input: {
  groupId: string;
  minSeq: number | null;
  shareable: boolean;
  run: (onAsk: () => void) => Promise<GroupLedgerSync>;
}): Promise<GroupLedgerSync> {
  const { groupId, minSeq, shareable, run } = input;
  const session = currentSession();
  const key = `${session.id}:${groupId}`;
  const previous = groupSyncsInFlight.get(key);
  const calledAt = nextTick();
  const asked = { lastAt: 0 };
  const entry = (async (): Promise<GroupLedgerSync> => {
    if (previous !== undefined) {
      const prior = await previous.entry.catch(() => null);
      session.assertCurrent();
      const askedSinceCall = previous.asked.lastAt > calledAt;
      if (shareable && prior !== null && (minSeq === null ? askedSinceCall : prior.ledger.lastSeq >= minSeq)) {
        asked.lastAt = previous.asked.lastAt;
        return prior;
      }
    }
    return await run(() => {
      asked.lastAt = nextTick();
    });
  })();
  const sync: GroupSync = { entry, asked };
  groupSyncsInFlight.set(key, sync);
  entry
    .finally(() => {
      if (groupSyncsInFlight.get(key) === sync) groupSyncsInFlight.delete(key);
    })
    .catch(() => undefined);
  return entry;
}

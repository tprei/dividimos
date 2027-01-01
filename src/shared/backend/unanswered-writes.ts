import { currentSession, onSessionChange } from "@/shared/backend/session";
import { isUnknownOutcome, RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";

type SentWrite<W> = { write: W; running: number; unanswered: boolean };

const everySent: ReadonlyMap<string, unknown>[] = [];

/** A payment, charge, group or room was sent and its answer never came. Only this page knows how to send it again. */
export function hasUnansweredWrites(): boolean {
  return everySent.some((sent) => sent.size > 0);
}

export function createUnansweredWrites<W extends { readonly id: string }>(
  endingCodes: ReadonlySet<RequestErrorCode> = new Set(),
) {
  const sent = new Map<string, SentWrite<W>>();
  everySent.push(sent);

  // Leaving the app's screens or switching accounts ends the session. A request it cut off may still have been stored.
  onSessionChange(() => {
    for (const entry of sent.values()) {
      entry.running = 0;
      entry.unanswered = true;
    }
  });

  return {
    all: (): SentWrite<W>[] => [...sent.values()],

    find(matches: (write: W) => boolean): W | undefined {
      for (const { write, running } of sent.values()) {
        if (running === 0 && matches(write)) return write;
      }
      return undefined;
    },

    async send<R>(write: W, request: (markStored: () => void) => Promise<R>): Promise<R> {
      const session = currentSession();
      const entry = sent.get(write.id) ?? { write, running: 0, unanswered: false };
      sent.set(write.id, entry);
      entry.running += 1;
      let isStored = false;
      try {
        const answer = await request(() => {
          isStored = true;
        });
        // An answer that arrives after its session ended reaches nobody, so the write stays held.
        if (session.isCurrent()) sent.delete(write.id);
        return answer;
      } catch (error) {
        if (!session.isCurrent()) throw error;
        entry.running -= 1;
        const isEnding = error instanceof RequestError && endingCodes.has(error.code);
        entry.unanswered = isStored || isUnknownOutcome(error) || (entry.unanswered && !isEnding);
        if (entry.running === 0 && !entry.unanswered) sent.delete(write.id);
        throw error;
      }
    },

    forget: (id: string): void => {
      sent.delete(id);
    },

    clear: (): void => sent.clear(),
  };
}

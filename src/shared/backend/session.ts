import { RequestError } from "@/shared/kernel/request-error";

/** One sign-in. Work that publishes after an await checks that its session is still the current one. */
export interface Session {
  readonly id: number;
  isCurrent(): boolean;
  assertCurrent(): void;
}

let sessions = 0;
const listeners = new Set<(session: Session) => void>();
let current = newSession();

function newSession(): Session {
  sessions += 1;
  const session: Session = {
    id: sessions,
    isCurrent: () => session === current,
    assertCurrent: () => {
      if (session !== current) throw new RequestError("unauthenticated");
    },
  };
  return session;
}

export function currentSession(): Session {
  return current;
}

export function onSessionChange(listener: (session: Session) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startNewSession(): Session {
  current = newSession();
  for (const listener of listeners) listener(current);
  return current;
}

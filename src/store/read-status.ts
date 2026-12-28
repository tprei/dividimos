import { useAppStore } from "@/store/app-store";
import { type ResourceReadState } from "@/shared/kernel/read-state";
import { RequestError, isAbandonedRequest } from "@/shared/kernel/request-error";
import { currentSession, type Session } from "@/shared/backend/session";

export interface ReadAttempt {
  generation: number;
  session: Session;
}

export const ACTIVITY_READ_KEY = "activity";

const readGenerations = new Map<string, ReadAttempt>();
const inFlightReads = new Map<string, Promise<void>>();
const pendingReads = new Map<string, { session: Session; read: Promise<void> }>();

function setReadState(key: string, read: ResourceReadState): void {
  if (key === ACTIVITY_READ_KEY) {
    useAppStore.getState().setActivityRead(read);
    return;
  }
  useAppStore.getState().setResourceRead(key, read);
}

export function beginRead(key: string): ReadAttempt {
  const previous = readGenerations.get(key);
  const attempt: ReadAttempt = {
    generation: (previous?.generation ?? 0) + 1,
    session: currentSession(),
  };
  readGenerations.set(key, attempt);
  setReadState(key, { status: "loading" });
  return attempt;
}

export function isCurrentRead(key: string, attempt: ReadAttempt): boolean {
  const current = readGenerations.get(key);
  return (
    current?.generation === attempt.generation &&
    current.session === attempt.session &&
    attempt.session.isCurrent()
  );
}

/** Retires the read in flight for `key` so its response never publishes; no-op when nothing is in flight. */
export function fenceRead(key: string): void {
  const previous = readGenerations.get(key);
  if (previous === undefined) return;
  readGenerations.set(key, { ...previous, generation: previous.generation + 1 });
}

export function currentReadAttempt(key: string): ReadAttempt | undefined {
  return readGenerations.get(key);
}

export function readAttemptsNow(): ReadonlyMap<string, ReadAttempt> {
  return new Map(readGenerations);
}

export function readInFlight(key: string): boolean {
  return inFlightReads.has(key);
}

export async function trackedRead<T>(
  key: string,
  attempt: ReadAttempt,
  read: () => Promise<T>,
  publish: (value: T) => void,
): Promise<T | null> {
  let value: T;
  try {
    value = await read();
  } catch (error) {
    if (!isCurrentRead(key, attempt)) return null;
    if (isAbandonedRequest(error)) throw error;
    setReadState(key, {
      status: "error",
      code: error instanceof RequestError ? error.code : "unknown",
    });
    throw error;
  }

  if (!isCurrentRead(key, attempt)) return null;
  publish(value);
  setReadState(key, { status: "ready" });
  return value;
}

function endCoalescedRead(key: string, read: Promise<void>): void {
  if (inFlightReads.get(key) !== read) return;
  inFlightReads.delete(key);
  const followUp = pendingReads.get(key);
  if (followUp === undefined) return;
  pendingReads.delete(key);
  inFlightReads.set(key, followUp.read);
}

function runCoalescedRead(key: string, run: () => Promise<void>): Promise<void> {
  const task = run().finally(() => endCoalescedRead(key, task));
  inFlightReads.set(key, task);
  return task;
}

/**
 * One read per key in flight and at most one follow-up queued behind it, so a
 * burst of triggers costs two requests; the follow-up never runs for another
 * account.
 */
export function coalescedRead(key: string, run: () => Promise<void>): Promise<void> {
  const current = inFlightReads.get(key);
  if (!current) return runCoalescedRead(key, run);

  const scheduled = pendingReads.get(key);
  if (scheduled?.session.isCurrent()) return scheduled.read;

  const session = currentSession();
  const followUp: Promise<void> = current.catch(() => undefined).then(() => {
    if (session.isCurrent()) return runCoalescedRead(key, run);
    endCoalescedRead(key, followUp);
  });
  pendingReads.set(key, { session, read: followUp });
  return followUp;
}

export function invalidateReadAttempts(): void {
  readGenerations.clear();
  inFlightReads.clear();
  pendingReads.clear();
}

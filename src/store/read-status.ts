import { useAppStore } from "@/store/app-store";
import { type ResourceReadState } from "@/shared/kernel/read-state";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError, isAbandonedRequest } from "@/shared/kernel/request-error";

export interface ReadAttempt {
  generation: number;
  authGeneration: number;
}

export const ACTIVITY_READ_KEY = "activity";

const readGenerations = new Map<string, ReadAttempt>();
const inFlightReads = new Map<string, Promise<void>>();
const pendingReads = new Map<string, Promise<void>>();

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
    authGeneration: getAuthGeneration(),
  };
  readGenerations.set(key, attempt);
  setReadState(key, { status: "loading" });
  return attempt;
}

export function isCurrentRead(key: string, attempt: ReadAttempt): boolean {
  const current = readGenerations.get(key);
  return (
    current?.generation === attempt.generation &&
    current.authGeneration === attempt.authGeneration &&
    getAuthGeneration() === attempt.authGeneration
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

function runCoalescedRead(key: string, run: () => Promise<void>): Promise<void> {
  const task = run().finally(() => {
    if (inFlightReads.get(key) !== task) return;
    inFlightReads.delete(key);
    const followUp = pendingReads.get(key);
    if (followUp) {
      pendingReads.delete(key);
      inFlightReads.set(key, followUp);
    }
  });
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
  if (scheduled) return scheduled;

  const authGeneration = getAuthGeneration();
  const followUp = current.catch(() => undefined).then(() => {
    if (getAuthGeneration() !== authGeneration) return;
    return runCoalescedRead(key, run);
  });
  pendingReads.set(key, followUp);
  return followUp;
}

export function invalidateReadAttempts(): void {
  readGenerations.clear();
  inFlightReads.clear();
  pendingReads.clear();
}

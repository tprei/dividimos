import { isUnknownOutcome } from "@/shared/kernel/request-error";

/** One save intent: its client id and, once sent, the exact content every retry must resend. */
export type CreateAttempt<T> = { clientId: string; sent: T | null };

export function freshCreateAttempt<T>(): CreateAttempt<T> {
  return { clientId: crypto.randomUUID(), sent: null };
}

/** What to send now: the frozen content while an earlier send's outcome is unknown, otherwise `next`. */
export function attemptToSend<T>(attempt: CreateAttempt<T>, next: T): CreateAttempt<T> & { sent: T } {
  return { clientId: attempt.clientId, sent: attempt.sent ?? next };
}

/** After a failed send: an unknown outcome keeps id and content; a definitive refusal starts a fresh attempt. */
export function attemptAfterFailure<T>(attempt: CreateAttempt<T> & { sent: T }, error: unknown): CreateAttempt<T> {
  return isUnknownOutcome(error) ? attempt : freshCreateAttempt<T>();
}

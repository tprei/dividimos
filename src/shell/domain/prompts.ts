import type { ClosedPrompts } from "@/shared/kernel/prompt-kind";

const QUIET_MS = 30 * 24 * 60 * 60 * 1000;

export function notificationQuiet({ notify }: ClosedPrompts, now: number): boolean {
  return notify !== undefined && now - notify < QUIET_MS;
}

export function installHintDue(closed: ClosedPrompts, returning: boolean, hasSharedExpense: boolean): boolean {
  return closed.install === undefined && (returning || hasSharedExpense);
}

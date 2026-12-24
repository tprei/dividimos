import { LedgerError } from "@/shared/kernel/request-error";

let pageLeaves = 0;

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    pageLeaves += 1;
  });
}

export function pageLeavesSoFar(): number {
  return pageLeaves;
}

export function networkFailure(cause: unknown, leavesAtStart: number): LedgerError {
  return new LedgerError("network", { cause, abandoned: pageLeaves !== leavesAtStart });
}

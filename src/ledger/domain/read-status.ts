import type { LedgerErrorCode } from "@/shared/kernel/request-error";

export type LedgerReadStatus =
  | { kind: "loading" }
  | { kind: "locked"; blockedAtSeq: number | null }
  | { kind: "ready"; lastSeq: number; pending?: true }
  | { kind: "stale"; lastSeq: number }
  | { kind: "error"; code: LedgerErrorCode };

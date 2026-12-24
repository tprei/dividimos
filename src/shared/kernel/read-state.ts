import type { RequestErrorCode } from "@/shared/kernel/request-error";

/**
 * Lifecycle of one resource read. An error carries its code so screens can
 * explain the failure instead of rendering an empty or settled state.
 */
export type ResourceReadState =
  | { status: "idle" | "loading" | "ready" }
  | { status: "error"; code: RequestErrorCode };

/** Nothing has been attempted for this resource yet. */
export const IDLE_READ: ResourceReadState = { status: "idle" };

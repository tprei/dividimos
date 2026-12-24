import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { ResourceReadState } from "@/shared/kernel/read-state";

export type ExpenseConflict =
  | { status: "none" }
  | { status: "loading"; expenseId: string }
  | { status: "ready"; expenseId: string; staleVersionNo: number | null }
  | { status: "error"; expenseId: string };

export const NO_CONFLICT: ExpenseConflict = { status: "none" };

export function conflictPanelStatus(
  conflict: ExpenseConflict,
  latestDetail: ExpenseDetail | null,
  read: ResourceReadState,
): "loading" | "ready" | "error" {
  if (conflict.status === "error") return "error";
  if (latestDetail) return "ready";
  if (read.status === "error") return "error";
  return "loading";
}

"use client";

import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import type { ResourceReadState } from "@/shared/kernel/read-state";

export function useExpenseDeletionNotice({
  expenseId,
  detail,
  me,
  read,
  nameOf,
}: {
  expenseId: string;
  detail: ExpenseDetail | undefined;
  me: Me | null;
  read: ResourceReadState;
  nameOf: (userId: string) => string;
}): void {
  const lastStatusRef = useRef({
    expenseId,
    status: detail?.expense.status,
    deletedAt: detail?.expense.deletedAt,
  });
  const armedReadRef = useRef<string | null>(null);
  useEffect(() => {
    const seen = lastStatusRef.current;
    const status = detail?.expense.status;
    const deletedAt = detail?.expense.deletedAt ?? null;
    const deletedBy = detail?.expense.deletedBy ?? null;
    const justArmed = read.status === "ready" && armedReadRef.current !== expenseId;
    if (justArmed) armedReadRef.current = expenseId;
    lastStatusRef.current = {
      expenseId,
      status,
      deletedAt: status === "deleted" ? deletedAt : seen.deletedAt,
    };
    if (
      !justArmed &&
      armedReadRef.current === expenseId &&
      seen.expenseId === expenseId &&
      seen.status === "active" &&
      status === "deleted" &&
      deletedAt !== null &&
      deletedAt !== seen.deletedAt &&
      me !== null &&
      deletedBy !== null &&
      deletedBy !== me.id
    ) {
      toast(`${nameOf(deletedBy)} excluiu essa conta`);
    }
  }, [detail, expenseId, me, nameOf, read.status]);
}

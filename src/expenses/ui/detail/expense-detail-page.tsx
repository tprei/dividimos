"use client";

import { useParams } from "next/navigation";
import { ExpenseDetail } from "@/expenses/ui/detail/expense-detail";

export function ExpenseDetailPage() {
  const params = useParams<{ id: string }>();
  return <ExpenseDetail expenseId={params.id} />;
}

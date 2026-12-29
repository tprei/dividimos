"use client";

import { useParams } from "next/navigation";
import { ExpenseDetail } from "@/expenses/ui/detail/expense-detail";
import { BillPayment } from "@/settlements/ui/pay/bill-payment";

export function BillPage() {
  const { id } = useParams<{ id: string }>();
  return <ExpenseDetail expenseId={id} payment={<BillPayment expenseId={id} />} />;
}

"use client";

import { useParams } from "next/navigation";
import { ExpenseDetail } from "@/expenses/ui/detail/expense-detail";
import { BillPayment } from "@/settlements/ui/pay/bill-payment";
import { useDeleteBill } from "@/settlements/ui/pay/use-delete-bill";

export function BillPage() {
  const { id } = useParams<{ id: string }>();
  const { askToDelete, deleteBillDialog } = useDeleteBill();
  return (
    <>
      <ExpenseDetail expenseId={id} payment={<BillPayment expenseId={id} />} onDelete={askToDelete} />
      {deleteBillDialog}
    </>
  );
}

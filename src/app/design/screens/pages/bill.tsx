import { ExpenseDetailPage } from "@/expenses/ui/detail/expense-detail-page";
import { ExpenseUnavailableView } from "@/expenses/ui/detail/expense-detail-states";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import { deletedBill, itemizedBill, singleTotalBill } from "../sample/bills";
import type { RenderedScreen, Screens } from "../screen";

function address(id: string) {
  return { path: `/app/bill/${id}`, params: { id } };
}

function billScreen(detail: ExpenseDetail): RenderedScreen {
  return {
    ...address(detail.expense.id),
    shell: "app",
    state: { expenseDetails: { [detail.expense.id]: detail } },
    render: () => <ExpenseDetailPage />,
  };
}

export const screens: Screens = {
  filled: billScreen(itemizedBill),
  empty: { ...address("conta-excluida"), shell: "app", render: () => <ExpenseUnavailableView /> },
  loading: { ...address(itemizedBill.expense.id), shell: "opening" },
  "single-total": billScreen(singleTotalBill),
  deleted: billScreen(deletedBill),
};

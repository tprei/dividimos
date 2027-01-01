import { ExpenseUnavailableView } from "@/expenses/ui/detail/expense-detail-states";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import { BillPage } from "@/shell/ui/bill-page/bill-page";
import type { AppState } from "@/store/app-store";
import { deletedBill, discountedBill, itemizedBill, pairBill, singleTotalBill } from "../sample/bills";
import { groupsState, truco } from "../sample/groups";
import {
  collectOne,
  collectSeveral,
  even,
  everyonePaid,
  paidPart,
  paidSome,
  nothingDue,
  paidOutsideTheBill,
  payLess,
  payMore,
  payPartElsewhere,
  paySomeoneElse,
  twoPaid,
  twoPaidOneLeft,
} from "../sample/truco-balances";
import { caioDinner, dinner, dinnerState, joaoPaidCaio, trip } from "../sample/trip";
import type { RenderedScreen, Screens } from "../screen";
import { Tapped } from "../tapped";

const DELETE_TAPS = ["Mais opções", "Excluir conta"];

function address(id: string) {
  return { path: `/app/bill/${id}`, params: { id } };
}

function billScreen(detail: ExpenseDetail, state: Partial<AppState> = {}): RenderedScreen {
  return {
    ...address(detail.expense.id),
    shell: "app",
    state: { ...state, expenseDetails: { [detail.expense.id]: detail } },
    render: () => <BillPage />,
  };
}

function deletingScreen(state: Partial<AppState>, detail: ExpenseDetail = singleTotalBill): RenderedScreen {
  return {
    ...billScreen(detail, state),
    render: () => (
      <Tapped buttons={DELETE_TAPS}>
        <BillPage />
      </Tapped>
    ),
  };
}

export const screens: Screens = {
  filled: billScreen(itemizedBill, groupsState(collectSeveral)),
  empty: { ...address("conta-excluida"), shell: "app", render: () => <ExpenseUnavailableView /> },
  loading: { ...address(itemizedBill.expense.id), shell: "opening" },
  discount: billScreen(discountedBill),
  "single-total": billScreen(singleTotalBill),
  "pay-more": billScreen(singleTotalBill, groupsState(payMore)),
  paid: billScreen(singleTotalBill, groupsState(paidPart)),
  "paid-some": billScreen(singleTotalBill, groupsState(paidSome)),
  "everyone-paid": billScreen(pairBill, groupsState(everyonePaid)),
  "pay-less": billScreen(singleTotalBill, groupsState(payLess)),
  "pay-part-elsewhere": billScreen(singleTotalBill, groupsState(payPartElsewhere)),
  "pay-someone-else": billScreen(singleTotalBill, groupsState(paySomeoneElse)),
  even: billScreen(singleTotalBill, groupsState(even)),
  "nothing-due": billScreen(singleTotalBill, groupsState(nothingDue)),
  "collect-one": billScreen(pairBill, groupsState(collectOne)),
  "payment-error": billScreen(singleTotalBill, {
    ...groupsState(truco),
    ledgerRead: { truco: { kind: "error", code: "network" } },
  }),
  delete: deletingScreen(groupsState(truco)),
  "delete-paid": deletingScreen(groupsState(twoPaid)),
  "delete-blocked": deletingScreen(groupsState(twoPaidOneLeft)),
  "delete-owing": deletingScreen(groupsState(paidOutsideTheBill)),
  "delete-guest-paid": deletingScreen(dinnerState(trip), dinner),
  "delete-guest-paid-other": deletingScreen(dinnerState(joaoPaidCaio, caioDinner), caioDinner),
  "delete-error": deletingScreen({
    ...groupsState(truco),
    ledgerRead: { truco: { kind: "error", code: "network" } },
  }),
  deleted: billScreen(deletedBill),
};

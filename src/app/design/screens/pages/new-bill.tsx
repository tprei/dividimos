import "@/account/application/connect-contexts";
import NewBillPage from "@/app/app/bill/new/page";
import { takeBillToGroup } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { ScannedItemsReview } from "@/expenses/ui/receipt/scanned-items-review";
import { WizardFrame } from "@/expenses/ui/wizard/wizard-frame";
import { allowSampleAi } from "../sample/account";
import { deliveryItems } from "../sample/bills";
import { groupsState, truco } from "../sample/groups";
import { bia, caio, marina, rafa } from "../sample/people";
import { discountedReceipt, leftOverReceipt, missingItemReceipt, receipt } from "../sample/receipts";
import { exampleOrder, shareSample } from "../sample/shared-images";
import { oneOfTwoGuestsOnLastBill } from "../sample/truco-balances";
import type { RenderedScreen, Screens } from "../screen";
import { Tapped } from "../tapped";

const path = "/app/bill/new";
const nothing = () => undefined;

function startBill(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Boteco da Esquina", "single_amount");
  draft.updateExpense({ totalAmountInput: receipt.totalCents });
}

function shareOrder(): void {
  allowSampleAi();
  shareSample(exampleOrder());
}

function shareBill(): void {
  startBill();
  takeBillToGroup(truco.group.id, marina);
}

function addDeliveryItems(): void {
  const { addItem } = useDraftStore.getState();
  for (const { quantityMilliunits, ...item } of deliveryItems) addItem({ ...item, quantity: quantityMilliunits });
}

function shareBillWithGuests(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Almoço do escritório", "itemized");
  addDeliveryItems();
  takeBillToGroup(truco.group.id, marina);
}

function shareDiscountedBill(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Almoço do escritório", "itemized", "Cantina da Praça");
  draft.updateExpense({ serviceFeeBasisPoints: 0, fixedFees: 199, discountCents: 2_500 });
  draft.replacePeople(truco.group.id, [marina, caio, bia, rafa], []);
  addDeliveryItems();
  const { items } = useDraftStore.getState();
  for (const [index, person] of [marina, caio, bia].entries()) draft.assignItemsEqually([items[index].id], [person.id]);
  draft.setPayerFull(marina.id);
}

function reviewReceipt(result: ScannedReceipt): RenderedScreen {
  return {
    path,
    shell: "app",
    render: () => (
      <WizardFrame header={null} question="what">
        <ScannedItemsReview result={result} onConfirm={nothing} onShare={nothing} onCancel={nothing} />
      </WizardFrame>
    ),
  };
}

const billWithGuests: RenderedScreen = {
  path,
  search: "resume=1",
  shell: "app",
  state: groupsState(oneOfTwoGuestsOnLastBill),
  prepare: shareBillWithGuests,
  render: () => <NewBillPage />,
};

const FIND_TAPS = ["Outra pessoa"];

export const screens: Screens = {
  filled: {
    path,
    search: "resume=1",
    shell: "app",
    state: groupsState(oneOfTwoGuestsOnLastBill),
    prepare: shareBill,
    render: () => <NewBillPage />,
  },
  empty: { path, shell: "app", render: () => <NewBillPage /> },
  loading: { path, shell: "opening" },
  receipt: reviewReceipt(receipt),
  "receipt-discount": reviewReceipt(discountedReceipt),
  "receipt-missing-item": reviewReceipt(missingItemReceipt),
  "receipt-left-over": reviewReceipt(leftOverReceipt),
  discount: { path, search: "resume=1", shell: "app", prepare: shareDiscountedBill, render: () => <NewBillPage /> },
  guests: billWithGuests,
  "find-guest": {
    ...billWithGuests,
    render: () => (
      <Tapped buttons={FIND_TAPS}>
        <NewBillPage />
      </Tapped>
    ),
  },
  "guests-loading": {
    path,
    search: "resume=1",
    shell: "app",
    state: { ...groupsState({ ...truco, guests: [] }), ledgerRead: {} },
    prepare: shareBill,
    render: () => <NewBillPage />,
  },
  "shared-reading": { path, search: "shared=true", shell: "app", prepare: shareOrder, render: () => <NewBillPage /> },
  "with-whom": { path, search: "resume=1", shell: "app", prepare: startBill, render: () => <NewBillPage /> },
  "room-with-whom": { path, search: "room=true", shell: "app", render: () => <NewBillPage /> },
};

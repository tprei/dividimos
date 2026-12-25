import NewBillPage from "@/app/app/bill/new/page";
import { useDraftStore } from "@/expenses/application/draft-store";
import { ScannedItemsReview } from "@/expenses/ui/receipt/scanned-items-review";
import { WizardFrame } from "@/expenses/ui/wizard/wizard-frame";
import { truco } from "../sample/groups";
import { bia, caio, marina, rafa } from "../sample/people";
import { receipt, splitModes } from "../sample/receipts";
import type { Screens } from "../screen";

const path = "/app/bill/new";
const nothing = () => undefined;

function startBill(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Boteco da Esquina", "single_amount");
  draft.updateExpense({ totalAmountInput: receipt.totalCents });
}

function shareBill(): void {
  startBill();
  const draft = useDraftStore.getState();
  draft.replacePeople(truco.group.id, [marina, caio, bia, rafa]);
  draft.splitBillEqually([marina.id, caio.id, bia.id, rafa.id]);
  draft.setPayerFull(marina.id);
}

export const screens: Screens = {
  filled: { path, search: "resume=1", shell: "app", prepare: shareBill, render: () => <NewBillPage /> },
  empty: { path, shell: "app", render: () => <NewBillPage /> },
  loading: { path, shell: "opening" },
  receipt: {
    path,
    shell: "app",
    answers: splitModes,
    render: () => (
      <WizardFrame header={null} question="what">
        <ScannedItemsReview result={receipt} onConfirm={nothing} onShare={nothing} onCancel={nothing} />
      </WizardFrame>
    ),
  },
  "with-whom": { path, search: "resume=1", shell: "app", prepare: startBill, render: () => <NewBillPage /> },
  "room-with-whom": { path, search: "room=true", shell: "app", render: () => <NewBillPage /> },
};

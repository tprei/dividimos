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
import { dinner, dinnerState, trip, tripAfterLunch, tripAfterRoom, tripWithoutGuests } from "../sample/trip";
import { oneOfTwoGuestsOnLastBill } from "../sample/truco-balances";
import type { RenderedScreen, Screens } from "../screen";
import { Tapped, type Tap } from "../tapped";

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

function shareDiscountedBill(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Almoço do escritório", "itemized", "Cantina da Praça");
  draft.updateExpense({ serviceFeeBasisPoints: 0, fixedFees: 199, discountCents: 2_500 });
  draft.replacePeople(truco.group.id, { participants: [marina, caio, bia, rafa] });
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

function startBreakfast(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Café na Lagoa", "single_amount");
  draft.updateExpense({ totalAmountInput: 16_800 });
  takeBillToGroup(trip.group.id, marina);
}

function startLunchByItems(): void {
  const draft = useDraftStore.getState();
  draft.setCurrentUser(marina);
  draft.createExpense("Almoço na Lagoa", "itemized");
  takeBillToGroup(trip.group.id, marina);
  addDeliveryItems();
  const { items, participants, guests } = useDraftStore.getState();
  draft.assignItemsEqually(
    [items[0].id],
    [...participants, ...guests].map(({ id }) => id),
  );
}

function startLooseBill(): void {
  startBill();
  const draft = useDraftStore.getState();
  draft.addParticipant(caio);
  draft.addGuest("João");
}

function nextBill(prepare: () => void, ...taps: Tap[]): RenderedScreen {
  return {
    path,
    search: "resume=1",
    shell: "app",
    state: groupsState(tripAfterLunch),
    prepare,
    render: () => (
      <Tapped buttons={taps}>
        <NewBillPage />
      </Tapped>
    ),
  };
}

const unreadGuests: Pick<RenderedScreen, "state" | "answers"> = {
  state: { ...groupsState(tripWithoutGuests), ledgerRead: { floripa: { kind: "error", code: "network" } } },
  answers: { get_group_ledger_metadata: null },
};

const changeGroup = /Viagem Floripa/;
const nameGuest: Tap[] = [changeGroup, /Novo convidado/, { type: "Tainá", into: "input[placeholder='Nome']" }];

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
  "next-bill": nextBill(startBreakfast),
  "next-bill-division": nextBill(startBreakfast, /Divide/),
  "next-bill-payer": nextBill(startBreakfast, /Pagou/),
  "next-bill-items": nextBill(startLunchByItems),
  "group-people": nextBill(startBreakfast, changeGroup),
  "guests-unread": { ...nextBill(startBreakfast), ...unreadGuests },
  "group-people-unread": { ...nextBill(startBreakfast, changeGroup), ...unreadGuests },
  "known-guest": nextBill(startBreakfast, changeGroup, /João/, /Adicionar pessoa/, {
    type: "joão",
    into: "input[aria-label='Adicionar pessoas']",
  }),
  "new-guest": nextBill(startBreakfast, ...nameGuest),
  "new-guest-added": nextBill(startBreakfast, ...nameGuest, "Adicionar"),
  "new-guest-same-name": nextBill(
    startBreakfast,
    changeGroup,
    /Novo convidado/,
    { type: "João", into: "input[placeholder='Nome']" },
    "Adicionar",
  ),
  "after-a-room": { ...nextBill(startBreakfast, changeGroup), state: groupsState(tripAfterRoom) },
  "loose-guest": { path, search: "resume=1", shell: "app", prepare: startLooseBill, render: () => <NewBillPage /> },
  "guest-paid-more": {
    path,
    search: `edit=${dinner.expense.id}`,
    shell: "app",
    state: dinnerState(trip),
    render: () => (
      <Tapped
        buttons={[
          /^Mudar Jantar no Ribeirão/,
          { type: "420,00", into: "input[aria-label='Valor total']" },
          "OK",
          "Salvar alterações",
        ]}
      >
        <NewBillPage />
      </Tapped>
    ),
  },
};

import { useDraftStore } from "@/expenses/application/draft-store";
import type { Person } from "@/people/domain/person";
import { userAlice } from "@/test/fixtures";

function aliceDraft(title: string, expenseType: "single_amount" | "itemized") {
  const store = useDraftStore.getState();
  store.setCurrentUser(userAlice);
  store.createExpense(title, expenseType);
  return store;
}

export function aliceSingleAmountDraft(title: string, totalCents: number, ...others: Person[]) {
  const store = aliceDraft(title, "single_amount");
  store.updateExpense({ totalAmountInput: totalCents });
  for (const other of others) store.addParticipant(other);
  return store;
}

export function aliceItemizedDraft(title: string, ...others: Person[]) {
  const store = aliceDraft(title, "itemized");
  for (const other of others) store.addParticipant(other);
  return store;
}

export function addDish(description: string, cents: number): string {
  useDraftStore.getState().addItem({ description, quantity: 1000, unitPriceCents: cents, totalPriceCents: cents });
  return useDraftStore.getState().items.at(-1)!.id;
}

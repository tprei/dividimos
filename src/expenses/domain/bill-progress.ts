import { unassignedItemCount } from "@/expenses/domain/bill-people";
import { hasUnreadTotal, personIdsOf, type ExpenseDraft } from "@/expenses/domain/expense-draft";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import type { BillLine, BillStep } from "@/expenses/domain/wizard-modes";

type AnsweredDraft = Pick<
  ExpenseDraft,
  "expense" | "totalAmountInput" | "items" | "participants" | "guests"
>;

/** The first question the draft has no answer for, or the last screen when it has them all. */
export function firstOpenQuestion(draft: AnsweredDraft, meId: string): BillStep {
  if (!draft.expense?.title.trim() || draftTotalCents(draft) <= 0 || hasUnreadTotal(draft.expense)) return "what";
  const hasOthers = draft.guests.length > 0 || draft.participants.some((person) => person.id !== meId);
  return hasOthers ? "check" : "who";
}

export interface BillScreen {
  step: BillStep;
  openLine: BillLine | null;
}

type DividedDraft = Pick<ExpenseDraft, "items" | "splits" | "payers" | "participants" | "guests">;

/** Items are handed out one by one, so an item with nobody or a person with nothing still needs a look. */
function hasItemsToHandOut({ items, splits, payers, participants, guests }: DividedDraft): boolean {
  if (items.length === 0) return false;
  const peopleIds = personIdsOf({ participants, guests });
  if (unassignedItemCount(items, splits, new Set(peopleIds)) > 0) return true;
  const involved = new Set([...splits, ...payers].map(({ userId }) => userId));
  return peopleIds.some((id) => !involved.has(id));
}

/** A screen of the draft. The last one opens on the division while there are items to hand out. */
export function screenAt(step: BillStep, draft: DividedDraft): BillScreen {
  return { step, openLine: step === "check" && hasItemsToHandOut(draft) ? "division" : null };
}

/** Where the draft goes on from what it already answers. */
export function nextScreen(draft: AnsweredDraft & DividedDraft, meId: string): BillScreen {
  return screenAt(firstOpenQuestion(draft, meId), draft);
}

/** True while the draft only says what and how much, so nothing else is lost if both are replaced. */
export function hasOnlyFirstAnswer(
  draft: AnsweredDraft & Pick<ExpenseDraft, "payers" | "receiptAccessKey" | "groupPick">,
  meId: string,
): boolean {
  return (
    draft.items.length === 0 &&
    draft.guests.length === 0 &&
    draft.payers.every((payer) => payer.userId === meId) &&
    draft.receiptAccessKey === null &&
    draft.groupPick === null &&
    !draft.expense?.groupId &&
    draft.participants.every((person) => person.id === meId)
  );
}

export interface BillReadiness {
  /** Something outside the form, such as a newer version of the bill. */
  outsideReason: string | null;
  title: string;
  amountValid: boolean;
  totalCents: number;
  /** Null for a bill with one total. */
  items: {
    count: number;
    invalidCount: number;
    serviceFeeValid: boolean;
    discountFits: boolean;
    unassignedCount: number;
  } | null;
  peopleCount: number;
  consumerCount: number;
  payerCount: number;
  paidInFull: boolean;
  /** How many people consumed or paid. */
  involvedCount: number;
}

/** What still keeps the bill from being saved, in the order the screen shows it. */
export function billBlocker(bill: BillReadiness): string | null {
  return bill.outsideReason ?? whatBlocker(bill) ?? splitBlocker(bill) ?? payerBlocker(bill);
}

function whatBlocker({ title, items, amountValid, totalCents }: BillReadiness): string | null {
  if (!title.trim()) return "Falta o nome da conta.";
  if (items?.count === 0) return "Ainda não tem nenhum item.";
  if (items && items.invalidCount > 0) return "Confira o valor dos itens.";
  if (items && !items.serviceFeeValid) return "Confira a taxa de serviço.";
  if (items && !items.discountFits) return "O desconto é maior que a soma dos itens.";
  if (!amountValid) return "O valor da conta está inválido.";
  return totalCents <= 0 ? "Falta o valor da conta." : null;
}

function splitBlocker({ peopleCount, items, consumerCount }: BillReadiness): string | null {
  if (peopleCount < 2) return "Falta alguém pra dividir com você.";
  if (items && items.unassignedCount > 0) return unassignedText(items.unassignedCount);
  return items === null && consumerCount === 0 ? "Escolha quem consumiu." : null;
}

function payerBlocker({ payerCount, paidInFull, involvedCount }: BillReadiness): string | null {
  if (payerCount === 0) return "Escolha quem pagou.";
  if (!paidInFull) return "O que foi pago não bate com o total.";
  return involvedCount < 2 ? "Falta alguém pra dividir com você." : null;
}

function unassignedText(count: number): string {
  return count === 1 ? "Falta dizer de quem é 1 item." : `Falta dizer de quem são ${count} itens.`;
}

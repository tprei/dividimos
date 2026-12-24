import { formatBRL } from "@/shared/kernel/cents";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";

export function buildDescription(
  amountCents: number,
  counterpartyName: string,
  payerIsSelf: boolean,
): string {
  if (amountCents <= 0) return "";
  return payerIsSelf
    ? `Cobrança de ${formatBRL(amountCents)} para ${counterpartyName}`
    : `Cobrança de ${formatBRL(amountCents)} de ${counterpartyName}`;
}

export function buildResult(
  amountCents: number,
  description: string,
  payerIsSelf: boolean,
  counterpartyHandle: string,
): TypedExpense {
  return {
    title: description || "Cobrança",
    amountCents,
    expenseType: "single_amount",
    splitType: "equal",
    allocations: [],
    items: [],
    participants: [
      {
        spokenName: counterpartyHandle,
        matchedHandle: counterpartyHandle,
        confidence: "high",
      },
    ],
    payerHandle: payerIsSelf ? "SELF" : counterpartyHandle,
    merchantName: null,
    confidence: "high",
  };
}

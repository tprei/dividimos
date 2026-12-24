export const SINGLE_AMOUNT_STEPS = ["Participantes", "Valor e divisão", "Quem pagou"] as const;

type SingleAmountInput = {
  title: string;
  peopleCount: number;
  amountValid: boolean;
  totalCents: number;
  consumerCount: number;
  payerCount: number;
  paidInFull: boolean;
  submitBlockedReason: string | null | undefined;
};

/** What is missing in each step, in step order. */
export function singleAmountBlockers(input: SingleAmountInput): (string | null)[] {
  return [detailsBlocker(input), amountBlocker(input), input.submitBlockedReason ?? payerBlocker(input)];
}

function detailsBlocker({ title, peopleCount }: SingleAmountInput): string | null {
  if (!title.trim()) return "Falta o nome da conta.";
  return peopleCount < 2 ? "Falta alguém pra dividir com você." : null;
}

function amountBlocker({ amountValid, totalCents, consumerCount }: SingleAmountInput): string | null {
  if (!amountValid) return "O valor da conta está inválido.";
  if (totalCents <= 0) return "Falta o valor da conta.";
  return consumerCount === 0 ? "Escolha quem consumiu." : null;
}

function payerBlocker({ payerCount, paidInFull }: SingleAmountInput): string | null {
  if (payerCount === 0) return "Escolha quem pagou.";
  return paidInFull ? null : "O que foi pago não bate com o total.";
}

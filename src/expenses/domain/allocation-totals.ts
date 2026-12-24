import type { ExpenseCents } from "@/shared/kernel/cents";
import { type ExpenseMoneyIssue, err } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";

export type AllocationBoundsInput = Readonly<{
  totalAmountCents: ExpenseCents;
  userShareCents: readonly ExpenseCents[];
  guestShareCents: readonly ExpenseCents[];
  payerCents: readonly ExpenseCents[];
}>;

export function bigSum(values: readonly ExpenseCents[]): bigint {
  let acc = BigInt(0);
  for (const v of values) {
    acc += BigInt(v as number);
  }
  return acc;
}

/**
 * Activation allocation totals. User shares plus guest shares must equal the
 * total exactly, and the registered-user payer sum must equal the total
 * exactly. Equality is cent-exact; no one-cent tolerance.
 */
export function validateActivationAllocationTotals(
  input: AllocationBoundsInput,
): ValidationResult<true, ExpenseMoneyIssue> {
  const totalBig = BigInt(input.totalAmountCents as number);
  const userBig = bigSum(input.userShareCents);
  const guestBig = bigSum(input.guestShareCents);
  const payerBig = bigSum(input.payerCents);
  if (userBig + guestBig !== totalBig) {
    return err({ code: "share_total_mismatch" });
  }
  if (payerBig !== totalBig) {
    return err({ code: "payer_total_mismatch" });
  }
  return { ok: true, value: true };
}

import { parseExpenseCents, type ExpenseCents } from "@/shared/kernel/cents";

export function testCents(value: number): ExpenseCents {
  const cents = parseExpenseCents(value, "allow");
  if (!cents.ok) throw new Error(`${value} is not an amount of an expense`);
  return cents.value;
}

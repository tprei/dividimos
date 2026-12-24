import { formatBRL } from "@/shared/kernel/cents";

/** "R$ 46,50 cada", or both amounts when the cents do not divide evenly. */
export function eachPart(ids: readonly string[], centsById: Readonly<Record<string, number>>): string {
  const amounts = [...new Set(ids.map((id) => centsById[id] ?? 0))].map(formatBRL);
  return amounts.length === 1 ? `${amounts[0]} cada` : amounts.join(" ou ");
}

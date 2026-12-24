import type { GroupEvent } from "@/conversations/domain/message";

export function mergeActivity(
  existing: GroupEvent[],
  incoming: GroupEvent[],
): { items: GroupEvent[]; oldestId: number | null } {
  const byId = new Map<number, GroupEvent>();
  for (const row of [...existing, ...incoming]) byId.set(row.id, row);
  const items = [...byId.values()].sort((a, b) => b.id - a.id);
  return { items, oldestId: items.length > 0 ? (items[items.length - 1]?.id ?? null) : null };
}

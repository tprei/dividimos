import type { GroupEvent } from "@/conversations/domain/message";

export function mergeActivity(existing: GroupEvent[], incoming: GroupEvent[]): GroupEvent[] {
  const byId = new Map<number, GroupEvent>();
  for (const row of [...existing, ...incoming]) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) => b.id - a.id);
}

import type { GroupEvent } from "@/conversations/domain/message";

export function payloadNumber(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function payloadString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function eventTotalCents(event: GroupEvent): number | null {
  if (event.kind === "expense_created") {
    return payloadNumber(event.payload, "totalCents");
  }
  if (event.kind === "expense_edited") {
    const change = event.payload.totalCents;
    return Array.isArray(change) && typeof change[1] === "number" ? change[1] : null;
  }
  return null;
}

export function eventTitle(event: GroupEvent): string {
  if (event.kind === "expense_edited") {
    const change = event.payload.title;
    if (Array.isArray(change) && typeof change[1] === "string" && change[1].length > 0) {
      return change[1];
    }
  }
  const fromPayload = payloadString(event.payload, "title");
  if (fromPayload) return fromPayload;
  return event.expenseTitle ?? "Conta";
}

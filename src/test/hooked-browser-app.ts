import { loadGroup } from "@/groups/application/load-group";
import { startNewSession } from "@/shared/backend/session";
import { payment } from "@/test/e2ee-actor-fixtures";
import type { E2eeActor } from "@/test/e2ee-actor";
import { enterBrowserAs } from "@/test/e2ee-browser";
import { host } from "./hooked-browser";

export async function openApp(actor: E2eeActor, groupId: string): Promise<void> {
  startNewSession();
  host.client = actor.client;
  await enterBrowserAs(actor);
  await loadGroup(groupId);
}

export function guestPays(groupId: string, guestId: string, toUserId: string, amountCents: number) {
  const paid = payment({ groupId, fromKind: "guest", fromId: guestId, toUserId, amountCents });
  return { ...paid, operationId: paid.settlementId, allowOverpay: true };
}

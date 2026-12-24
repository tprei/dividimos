import { freshConfirmedLedger } from "@/groups/application/leave-group";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { transfersOf } from "@/ledger/domain/group-balances";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { type NotifyOutcome, dispatchNotification } from "@/notifications/application/announce-event";
import { useAppStore } from "@/store/app-store";

export type NudgeDelivery =
  | "delivered"
  | "suppressed"
  | "unavailable"
  | "failed";

export interface NudgeResult {
  ack: MutationAck;
  delivery: NudgeDelivery;
}

function nudgeDelivery(outcome: NotifyOutcome | null): NudgeDelivery {
  if (outcome === null) return "failed";
  if (outcome.sent > 0) return "delivered";
  if (outcome.failed > 0 || outcome.skipped > 0) return "failed";
  if (outcome.recipients === 0) return "suppressed";
  return "unavailable";
}

export async function sendNudge(groupId: string, userId: string): Promise<NudgeResult> {
  const fold = await freshConfirmedLedger(groupId);
  const me = useAppStore.getState().me;
  if (!me) throw new RequestError("unauthenticated");
  const owesMe = transfersOf(fold).some((t) => t.fromId === userId && t.toId === me.id && t.amountCents > 0);
  if (!owesMe) throw new RequestError("no_debt");

  const ack = await rpc("send_nudge", { p_group_id: groupId, p_user_id: userId }, decodeMutationAck);
  if (ack.eventId === null) return { ack, delivery: "suppressed" };

  const outcome = await dispatchNotification(ack.eventId, { groupId, kind: "nudge" });
  return { ack, delivery: nudgeDelivery(outcome) };
}

/** Re-dispatches a nudge event whose delivery failed. */
export async function retryNudgeDispatch(eventId: number, groupId: string): Promise<NudgeDelivery> {
  return nudgeDelivery(await dispatchNotification(eventId, { groupId, kind: "nudge" }));
}

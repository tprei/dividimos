import { freshConfirmedLedger } from "@/groups/application/leave-group";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/lib/ledger/decode-mutation-ack";
import { transfersOf } from "@/lib/ledger/facts/fold";
import { rpc } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { type NotifyOutcome, dispatchNotification } from "@/lib/sync/mutation-outcome";
import { useAppStore } from "@/stores/app-store";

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
  if (!me) throw new LedgerError("unauthenticated");
  const owesMe = transfersOf(fold).some((t) => t.fromId === userId && t.toId === me.id && t.amountCents > 0);
  if (!owesMe) throw new LedgerError("no_debt");

  const ack = await rpc("send_nudge", { p_group_id: groupId, p_user_id: userId }, decodeMutationAck);
  if (ack.eventId === null) return { ack, delivery: "suppressed" };

  const outcome = await dispatchNotification(ack.eventId, { groupId, kind: "nudge" });
  return { ack, delivery: nudgeDelivery(outcome) };
}

/** Re-dispatches a nudge event whose delivery failed. */
export async function retryNudgeDispatch(eventId: number, groupId: string): Promise<NudgeDelivery> {
  return nudgeDelivery(await dispatchNotification(eventId, { groupId, kind: "nudge" }));
}

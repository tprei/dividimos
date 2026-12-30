import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { userNetCents, balancesOf } from "@/ledger/domain/group-balances";
import { rpc } from "@/shared/backend/rpc";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { isOutOfGroup } from "./answer-invitation";
import { fenceDroppedGroupReads } from "./read-group";
import { RequestError, isUnknownOutcome } from "@/shared/kernel/request-error";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { notify } from "@/notifications/application/announce-event";
import { useAppStore } from "@/store/app-store";
import { currentSession } from "@/shared/backend/session";

export async function freshConfirmedLedger(groupId: string) {
  const session = currentSession();
  const state = await requireReadyLedger(groupId);
  session.assertCurrent();
  return state;
}

export async function assertSettledInGroup(groupId: string, userId: string): Promise<void> {
  const net = userNetCents(balancesOf(await freshConfirmedLedger(groupId)), userId);
  if (net !== 0) throw new RequestError("outstanding_balance");
}

/** The group stays in the store while the request runs: its screen holds the question that shows the wait and the error. */
export async function leaveGroup(groupId: string): Promise<MutationAck | null> {
  const session = currentSession();
  const { me, groups } = useAppStore.getState();
  if (me === null) throw new RequestError("unauthenticated");
  const group = groups[groupId]?.group;
  let ack: MutationAck | null = null;
  let requested = false;
  try {
    await assertSettledInGroup(groupId, me.id);
    requested = true;
    ack = await withinDeadline(rpc("leave_group", { p_group_id: groupId }, decodeMutationAck));
  } catch (error) {
    const mayBeOut =
      (requested && isUnknownOutcome(error)) || (error instanceof RequestError && error.code === "not_a_member");
    const out = mayBeOut && session.isCurrent() && (await isOutOfGroup(groupId));
    if (!out || !session.isCurrent()) throw error;
  }
  if (!session.isCurrent()) return ack;
  const state = useAppStore.getState();
  state.removeGroup(groupId);
  fenceDroppedGroupReads([groupId], state);
  if (ack !== null) notify(ack.eventId, { groupId, kind: "member_left", group });
  return ack;
}

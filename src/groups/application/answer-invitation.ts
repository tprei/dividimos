import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { userNetCents, balancesOf } from "@/ledger/domain/group-balances";
import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "./load-group";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { notify } from "@/notifications/application/announce-event";
import { useAppStore } from "@/store/app-store";
import { currentSession } from "@/shared/backend/session";
import { memberOf } from "@/groups/domain/membership";

const INVITE_CLOSED: Partial<Record<RequestErrorCode, true>> = {
  not_invited: true,
  member_excluded: true,
  group_not_found: true,
};

function isInviteClosed(error: unknown): error is RequestError {
  return error instanceof RequestError && INVITE_CLOSED[error.code] === true;
}

export async function isOutOfGroup(groupId: string): Promise<boolean> {
  try {
    await loadGroup(groupId);
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "not_a_member") throw error;
  }
  return useAppStore.getState().groups[groupId] === undefined;
}

export async function acceptInvitation(groupId: string): Promise<MutationAck | null> {
  const session = currentSession();
  let ack: MutationAck | null = null;
  let refusal: RequestError | null = null;
  try {
    ack = await rpc("accept_invitation", { p_group_id: groupId }, decodeMutationAck);
  } catch (error) {
    if (!isInviteClosed(error) || !session.isCurrent()) throw error;
    refusal = error;
  }

  // Confirm against authoritative membership before reporting success, so the
  // screen never unlocks chat and payment on an unconfirmed transition.
  await loadGroup(groupId);
  if (!session.isCurrent()) {
    if (refusal !== null) throw refusal;
    return ack;
  }

  const meId = useAppStore.getState().me?.id;
  const mine = memberOf(useAppStore
    .getState()
    .groups[groupId]?.members, meId);
  if (mine?.status !== "accepted") {
    throw refusal ?? new RequestError("unknown");
  }
  if (ack !== null) notify(ack.eventId, { groupId, kind: "member_joined" });
  return ack;
}

export async function declineInvitation(groupId: string): Promise<MutationAck | null> {
  const session = currentSession();
  let ack: MutationAck | null = null;
  try {
    ack = await rpc("decline_invitation", { p_group_id: groupId }, decodeMutationAck);
  } catch (error) {
    if (!isInviteClosed(error) || !session.isCurrent() || !(await isOutOfGroup(groupId))) throw error;
  }
  if (!session.isCurrent()) return ack;
  useAppStore.getState().removeGroup(groupId);
  if (ack !== null) notify(ack.eventId);
  return ack;
}

export async function readInvitationNetForConsent(groupId: string): Promise<number | null> {
  const viewer = useAppStore.getState().me;
  if (viewer === null) return null;
  const session = currentSession();
  const state = await requireReadyLedger(groupId).catch(() => null);
  if (state === null || !session.isCurrent()) return null;
  return userNetCents(balancesOf(state), viewer.id);
}

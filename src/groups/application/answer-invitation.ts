import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { userNetCents, balancesOf } from "@/ledger/domain/group-balances";
import { rpc } from "@/shared/backend/rpc";
import { loadGroup } from "./load-group";
import { RequestError } from "@/shared/kernel/request-error";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { notify } from "@/notifications/application/announce-event";
import { useAppStore } from "@/store/app-store";
import { currentSession } from "@/shared/backend/session";
import { memberOf } from "@/groups/domain/membership";

export async function acceptInvitation(groupId: string): Promise<MutationAck> {
  const session = currentSession();
  const ack = await rpc("accept_invitation", { p_group_id: groupId }, decodeMutationAck);

  // Confirm against authoritative membership before reporting success, so the
  // screen never unlocks chat and payment on an unconfirmed transition.
  await loadGroup(groupId);
  if (!session.isCurrent()) return ack;

  const meId = useAppStore.getState().me?.id;
  const mine = memberOf(useAppStore
    .getState()
    .groups[groupId]?.members, meId);
  if (mine?.status !== "accepted") {
    throw new RequestError("unknown");
  }
  notify(ack.eventId, { groupId, kind: "member_joined" });
  return ack;
}

export async function declineInvitation(groupId: string): Promise<MutationAck> {
  const session = currentSession();
  const ack = await rpc("decline_invitation", { p_group_id: groupId }, decodeMutationAck);
  if (!session.isCurrent()) return ack;
  useAppStore.getState().removeGroup(groupId);
  notify(ack.eventId);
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

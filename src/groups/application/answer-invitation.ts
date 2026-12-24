import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/lib/ledger/decode-mutation-ack";
import { userNetCents, balancesOf } from "@/lib/ledger/facts/fold";
import { rpc } from "@/lib/sync/client";
import { refreshGroup } from "./refresh-group";
import { LedgerError } from "@/lib/sync/errors";
import { requireReadyLedger } from "@/lib/sync/ledger-read-context";
import { notify } from "@/lib/sync/mutation-outcome";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/stores/app-store";

export async function acceptInvitation(groupId: string): Promise<MutationAck> {
  const generation = getAuthGeneration();
  const ack = await rpc("accept_invitation", { p_group_id: groupId }, decodeMutationAck);

  // Confirm against authoritative membership before reporting success, so the
  // screen never unlocks chat and payment on an unconfirmed transition.
  await refreshGroup(groupId);
  if (getAuthGeneration() !== generation) return ack;

  const meId = useAppStore.getState().me?.id;
  const mine = useAppStore
    .getState()
    .groups[groupId]?.members.find((member) => member.userId === meId);
  if (mine?.status !== "accepted") {
    throw new LedgerError("unknown");
  }
  notify(ack.eventId, { groupId, kind: "member_joined" });
  return ack;
}

export async function declineInvitation(groupId: string): Promise<MutationAck> {
  const generation = getAuthGeneration();
  const ack = await rpc("decline_invitation", { p_group_id: groupId }, decodeMutationAck);
  if (getAuthGeneration() !== generation) return ack;
  useAppStore.getState().removeGroup(groupId);
  notify(ack.eventId);
  return ack;
}

export async function readInvitationNetForConsent(groupId: string): Promise<number | null> {
  const viewer = useAppStore.getState().me;
  if (viewer === null) return null;
  const auth = getAuthGeneration();
  const state = await requireReadyLedger(groupId).catch(() => null);
  if (state === null || getAuthGeneration() !== auth) return null;
  return userNetCents(balancesOf(state), viewer.id);
}

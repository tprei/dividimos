import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { decodeMutationAck } from "@/lib/ledger/decode-mutation-ack";
import { userNetCents, balancesOf } from "@/lib/ledger/facts/fold";
import { rpc } from "@/lib/sync/client";
import { refreshGroup } from "./refresh-group";
import { LedgerError } from "@/lib/sync/errors";
import { requireReadyLedger } from "@/lib/sync/ledger-read-context";
import { notify } from "@/lib/sync/mutation-outcome";
import { type RollbackStep, rollbackAndReconcile } from "@/shared/backend/rollback";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/stores/app-store";

export async function freshConfirmedLedger(groupId: string) {
  const auth = getAuthGeneration();
  const state = await requireReadyLedger(groupId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return state;
}

export async function assertSettledInGroup(groupId: string, userId: string): Promise<void> {
  const net = userNetCents(balancesOf(await freshConfirmedLedger(groupId)), userId);
  if (net !== 0) throw new LedgerError("outstanding_balance");
}

export async function leaveGroup(groupId: string): Promise<MutationAck> {
  const generation = getAuthGeneration();
  const meId = useAppStore.getState().me?.id;
  if (meId === undefined) throw new LedgerError("unauthenticated");
  await assertSettledInGroup(groupId, meId);
  const priorGroup = useAppStore.getState().groups[groupId];
  const rollback: RollbackStep[] = [];
  if (priorGroup) {
    useAppStore.getState().patch((s) => {
      const groups = { ...s.groups };
      delete groups[groupId];
      return { groups, groupOrder: s.groupOrder.filter((id) => id !== groupId) };
    });
    rollback.push(() => {
      const state = useAppStore.getState();
      if (state.groups[groupId]) return;
      state.patch((s) => ({
        groups: { ...s.groups, [groupId]: priorGroup },
        groupOrder: s.groupOrder.includes(groupId) ? s.groupOrder : [...s.groupOrder, groupId],
      }));
    });
  }

  try {
    const ack = await rpc("leave_group", { p_group_id: groupId }, decodeMutationAck);
    if (getAuthGeneration() !== generation) return ack;
    useAppStore.getState().removeGroup(groupId);
    notify(ack.eventId, { groupId, kind: "member_left", group: priorGroup?.group });
    return ack;
  } catch (error) {
    // A sign-out or account switch reset the store while this was in flight;
    // restoring the snapshot would hand the old account's group to the new one.
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile(rollback, groupId, error, refreshGroup);
  }
}

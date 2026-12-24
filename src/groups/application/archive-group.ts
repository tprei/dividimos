import { decodeWire, WireString } from "@/shared/kernel/wire";
import { z } from "zod/mini";
import { assertSettledInGroup } from "@/groups/application/leave-group";
import { rpc } from "@/shared/backend/rpc";
import { refreshGroup } from "./refresh-group";
import { LedgerError } from "@/shared/kernel/request-error";
import { rollbackAndReconcile } from "@/shared/backend/rollback";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";

const GroupArchiveAckSchema = z.object({ groupId: WireString, archivedAt: z.nullable(WireString) });

async function commitGroupArchive(
  groupId: string,
  optimisticArchivedAt: string | null,
  name: "archive_group" | "unarchive_group",
): Promise<void> {
  const generation = getAuthGeneration();
  const prior = useAppStore.getState().groups[groupId];
  useAppStore.getState().setGroupArchivedAt(groupId, optimisticArchivedAt);
  const patched = useAppStore.getState().groups[groupId];
  try {
    const ack = await rpc(name, { p_group_id: groupId }, (raw) => decodeWire(GroupArchiveAckSchema, raw));
    if (getAuthGeneration() !== generation) return;
    const state = useAppStore.getState();
    if (state.groups[groupId] !== patched) return;
    state.setGroupArchivedAt(groupId, ack.archivedAt);
  } catch (error) {
    if (getAuthGeneration() !== generation) throw error;
    rollbackAndReconcile(
      [
        () => {
          const state = useAppStore.getState();
          if (prior === undefined || state.groups[groupId] !== patched) return;
          state.patch((s) => ({ groups: { ...s.groups, [groupId]: prior } }));
        },
      ],
      groupId,
      error,
      refreshGroup,
    );
  }
}

export async function archiveGroup(groupId: string): Promise<void> {
  const meId = useAppStore.getState().me?.id;
  if (meId === undefined) throw new LedgerError("unauthenticated");
  await assertSettledInGroup(groupId, meId);
  await commitGroupArchive(groupId, new Date().toISOString(), "archive_group");
}

export async function unarchiveGroup(groupId: string): Promise<void> {
  await commitGroupArchive(groupId, null, "unarchive_group");
}

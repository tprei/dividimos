import { loadGroup } from "@/groups/application/load-group";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { currentSession } from "@/shared/backend/session";
import { groupProfileAtCurrentEpoch, photoAtEpoch, setGroupProfile } from "./group-profile";

export async function renameGroup(groupId: string, name: string): Promise<void> {
  const session = currentSession();
  await withCurrentEpoch(groupId, async () => {
    const current = await groupProfileAtCurrentEpoch(groupId);
    await setGroupProfile({
      groupId,
      expectedRevision: current.wire.revision,
      value: { ...current.value, name },
      photo: await photoAtEpoch(groupId, current),
    });
  });
  session.assertCurrent();
  await loadGroup(groupId);
}

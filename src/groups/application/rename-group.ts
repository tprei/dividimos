import { loadGroup } from "@/groups/application/load-group";
import { editGroupProfile } from "@/groups/application/edit-group-profile";
import { currentSession } from "@/shared/backend/session";
import { groupProfileAtCurrentEpoch, photoAtEpoch, setGroupProfile } from "./group-profile";

export async function renameGroup(groupId: string, name: string): Promise<void> {
  const session = currentSession();
  await editGroupProfile(groupId, async () => {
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

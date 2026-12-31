import { epochKey, knownCurrentEpoch } from "@/keys/application/epoch-keys";
import { currentEpochKey, requestGroupKeys } from "@/keys/application/load-group-keys";
import { settleAccountKeys } from "@/keys/application/unlock-account";

export async function loadMissingGroupKey(groupId: string): Promise<void> {
  const epoch = knownCurrentEpoch(groupId);
  if (epoch !== undefined && (await epochKey(groupId, epoch)) !== null) return;
  await settleAccountKeys();
  await requestGroupKeys();
  await currentEpochKey(groupId);
}

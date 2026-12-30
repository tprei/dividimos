import { epochKey, knownCurrentEpoch } from "@/keys/application/epoch-keys";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { settleAccountKeys } from "@/keys/application/unlock-account";
import { RequestError } from "@/shared/kernel/request-error";

export async function loadMissingGroupKey(groupId: string): Promise<void> {
  const epoch = knownCurrentEpoch(groupId);
  if (epoch !== undefined && await epochKey(groupId, epoch) !== null) return;
  await settleAccountKeys();
  await requestGroupKeys();
  if (knownCurrentEpoch(groupId) === undefined) throw new RequestError("group_locked");
}

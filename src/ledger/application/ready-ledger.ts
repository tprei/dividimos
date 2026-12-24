import type { GroupLedgerState } from "@/ledger/domain/fold";
import type { ContentV1 } from "@/ledger/domain/facts";
import { useAppStore } from "@/store/app-store";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { sessionUserId } from "@/keys/application/unlock-account";
import { readCachedContents } from "@/ledger/infrastructure/ledger-cache";
import { loadContentVersions, loadLedger, type ExpenseVersionRef } from "./load-ledger";

export async function currentViewerId(): Promise<string> {
  // The store has no viewer on a fresh /join; the session's account is the one the read is for.
  return useAppStore.getState().me?.id ?? sessionUserId();
}

export async function contentsFor(
  groupId: string,
  refs: readonly ExpenseVersionRef[],
): Promise<Map<string, Map<number, ContentV1>>> {
  const auth = getAuthGeneration();
  const contents = await readCachedContents(refs.map(({ expenseId }) => expenseId));
  const missing = refs.filter(({ expenseId, versionNo }) => contents.get(expenseId)?.has(versionNo) !== true);
  if (missing.length === 0) return contents;
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  for (const row of await loadContentVersions(groupId, missing)) {
    const versions = contents.get(row.expenseId) ?? new Map<number, ContentV1>();
    versions.set(row.versionNo, row.content);
    contents.set(row.expenseId, versions);
  }
  return contents;
}

/** Every fact up to the end of the stream opened; a blocked fold is neither shown nor built on. */
export async function completeLedger(groupId: string): Promise<GroupLedgerState> {
  const auth = getAuthGeneration();
  const ledger = await loadLedger(groupId);
  if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
  if (ledger.blockedAtSeq !== null) throw new RequestError("group_locked");
  return ledger.state;
}

/** The complete fold a financial action may build on, in a group this device can write to. */
export async function requireReadyLedger(groupId: string): Promise<GroupLedgerState> {
  const state = await completeLedger(groupId);
  await currentEpochKey(groupId);
  return state;
}

import { useAppStore } from "@/store/app-store";
import type { UserProfile } from "@/people/domain/person";
import { decodeUserProfiles } from "@/people/infrastructure/profile-wire";
import {
  advanceBlockListEpoch,
  catchUpBootstrap,
  currentBlockListEpoch,
  loadedConversationIds,
  reloadClearedConversations,
} from "./start-up";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { readUserBlocks } from "@/people/infrastructure/block-rpc";

async function publishBlocks(users: UserProfile[], readEpoch?: number): Promise<void> {
  if (!useAppStore.getState().hydrated) await useAppStore.persist.rehydrate();
  if (readEpoch !== undefined && currentBlockListEpoch() !== readEpoch) return;
  advanceBlockListEpoch();
  useAppStore.getState().applyUserBlocks(users);
}

async function changeBlock(fn: "block_user" | "unblock_user", userId: string): Promise<void> {
  const generation = getAuthGeneration();
  const users = await rpc(fn, { p_user_id: userId }, decodeUserProfiles);
  if (getAuthGeneration() !== generation) return;

  const loadedIds = loadedConversationIds();
  await publishBlocks(users);

  void catchUpBootstrap()
    .then(() => reloadClearedConversations(loadedIds, generation))
    .catch(() => undefined);
}

export function blockUser(userId: string): Promise<void> {
  return changeBlock("block_user", userId);
}

export function unblockUser(userId: string): Promise<void> {
  return changeBlock("unblock_user", userId);
}

export function handleBlocksChanged(): void {
  const generation = getAuthGeneration();
  const loadedIds = loadedConversationIds();
  advanceBlockListEpoch();
  void catchUpBootstrap()
    .then(() => reloadClearedConversations(loadedIds, generation))
    .catch(() => undefined);
}

export async function loadUserBlocks(): Promise<UserProfile[]> {
  const generation = getAuthGeneration();
  const epoch = currentBlockListEpoch();
  const users = await readUserBlocks();
  if (getAuthGeneration() === generation) await publishBlocks(users, epoch);
  return users;
}


import { useAppStore } from "@/store/app-store";
import type { Person } from "@/people/domain/person";
import { decodeUserProfiles } from "@/people/infrastructure/profile-wire";
import {
  advanceBlockListEpoch,
  catchUpStartUp,
  currentBlockListEpoch,
  loadedConversationIds,
  reloadClearedConversations,
} from "./start-up";
import { rpc } from "@/shared/backend/rpc";
import { readUserBlocks } from "@/people/infrastructure/block-rpc";
import { currentSession } from "@/shared/backend/session";

async function publishBlocks(users: Person[], readEpoch?: number): Promise<void> {
  if (!useAppStore.getState().hydrated) await useAppStore.persist.rehydrate();
  if (readEpoch !== undefined && currentBlockListEpoch() !== readEpoch) return;
  advanceBlockListEpoch();
  useAppStore.getState().applyUserBlocks(users);
}

async function changeBlock(fn: "block_user" | "unblock_user", userId: string): Promise<void> {
  const session = currentSession();
  const users = await rpc(fn, { p_user_id: userId }, decodeUserProfiles);
  if (!session.isCurrent()) return;

  const loadedIds = loadedConversationIds();
  await publishBlocks(users);

  void catchUpStartUp()
    .then(() => reloadClearedConversations(loadedIds, session))
    .catch(() => undefined);
}

export function blockUser(userId: string): Promise<void> {
  return changeBlock("block_user", userId);
}

export function unblockUser(userId: string): Promise<void> {
  return changeBlock("unblock_user", userId);
}

export function handleBlocksChanged(): void {
  const session = currentSession();
  const loadedIds = loadedConversationIds();
  advanceBlockListEpoch();
  void catchUpStartUp()
    .then(() => reloadClearedConversations(loadedIds, session))
    .catch(() => undefined);
}

export async function loadUserBlocks(): Promise<Person[]> {
  const session = currentSession();
  const epoch = currentBlockListEpoch();
  const users = await readUserBlocks();
  if (session.isCurrent()) await publishBlocks(users, epoch);
  return users;
}


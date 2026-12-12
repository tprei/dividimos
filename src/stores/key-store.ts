"use client";

import { create } from "zustand";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import type { E2eeSupportFailure } from "@/lib/e2ee/support";
import type { DeviceApprovalRow } from "@/lib/sync/device-approval";
import type { RotationBlocker } from "@/lib/sync/keyring-rotation";
import type { GroupMember, GroupSnapshot } from "@/types/ledger";

export type KeyStoreStatus = "unknown" | "unsupported" | "needs_unlock" | "unlocking" | "ready";

export type PendingReshare = { userId: string; generation: number };

export type ChangedIdentity = { generation: number; endorsed: boolean };

export type ReshareActionState = "busy" | "done" | "error";

export type ReshareTarget = { groupId: string; userId: string; generation: number };

type KeyStateData = {
  status: KeyStoreStatus;
  supportFailures: readonly E2eeSupportFailure[];
  userId: string | null;
  account: UnlockedAccount | null;
  lockedGroupIds: string[];
  rotationRequiredGroupIds: string[];
  pendingReshares: Record<string, PendingReshare[]>;
  changedIdentities: Record<string, ChangedIdentity>;
  reshareActions: Record<string, ReshareActionState>;
  rotationBlockers: Record<string, RotationBlocker>;
  deviceApprovalRequests: DeviceApprovalRow[];
  backupOfferGroupId: string | null;
  durableStorageDenied: boolean;
  groupEpochs: Record<string, number>;
};

type KeyState = KeyStateData & {
  setStatus: (status: KeyStoreStatus) => void;
  setSupportFailures: (failures: readonly E2eeSupportFailure[]) => void;
  setUserId: (userId: string | null) => void;
  setAccount: (account: UnlockedAccount | null) => void;
  setLockedGroupIds: (groupIds: string[]) => void;
  setRotationRequiredGroupIds: (groupIds: string[]) => void;
  setPendingReshares: (pending: Record<string, PendingReshare[]>) => void;
  setChangedIdentities: (changed: Record<string, ChangedIdentity>) => void;
  setReshareAction: (key: string, action: ReshareActionState) => void;
  clearReshareAction: (key: string) => void;
  setRotationBlocker: (groupId: string, blocker: RotationBlocker | null) => void;
  setDeviceApprovalRequests: (rows: DeviceApprovalRow[]) => void;
  setBackupOfferGroupId: (groupId: string | null) => void;
  setDurableStorageDenied: (denied: boolean) => void;
  setGroupEpochs: (groupEpochs: Record<string, number>) => void;
  reset: () => void;
};

const INITIAL: KeyStateData = {
  status: "unknown",
  supportFailures: [],
  userId: null,
  account: null,
  lockedGroupIds: [],
  rotationRequiredGroupIds: [],
  pendingReshares: {},
  changedIdentities: {},
  reshareActions: {},
  rotationBlockers: {},
  deviceApprovalRequests: [],
  backupOfferGroupId: null,
  durableStorageDenied: false,
  groupEpochs: {},
};

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function samePending(left: Record<string, PendingReshare[]>, right: Record<string, PendingReshare[]>): boolean {
  const groupIds = Object.keys(right);
  return sameIds(Object.keys(left), groupIds) && groupIds.every((groupId) => {
    const before = left[groupId];
    const after = right[groupId];
    return before.length === after.length && before.every(
      (entry, index) => entry.userId === after[index].userId && entry.generation === after[index].generation,
    );
  });
}

function sameBlocker(left: RotationBlocker | undefined, right: RotationBlocker): boolean {
  return left?.code === right.code && left.memberId === right.memberId;
}

// Group and user ids are UUIDs, so the separator cannot occur inside either.
export function reshareKey({ groupId, userId, generation }: ReshareTarget): string {
  return `${groupId}:${userId}:${generation}`;
}

export function reshareTargetOf(key: string): ReshareTarget {
  const [groupId, userId, generation] = key.split(":");
  return { groupId, userId, generation: Number(generation) };
}

type ReshareState = Pick<KeyState, "lockedGroupIds" | "pendingReshares" | "reshareActions">;

export interface ReshareCard {
  key: string;
  target: ReshareTarget;
  member: GroupMember;
}

export function reshareCardsOf(
  groupId: string,
  snapshot: GroupSnapshot | null | undefined,
  viewerId: string | undefined,
  state: ReshareState,
): ReshareCard[] {
  if (!snapshot || viewerId === undefined || state.lockedGroupIds.includes(groupId)) return [];
  if (!snapshot.members.some((member) => member.userId === viewerId && member.status === "accepted")) return [];
  const keys = new Set([
    ...(state.pendingReshares[groupId] ?? []).map((entry) => reshareKey({ groupId, ...entry })),
    ...Object.keys(state.reshareActions).filter((key) => key.startsWith(`${groupId}:`)),
  ]);
  return [...keys].flatMap((key) => {
    const target = reshareTargetOf(key);
    const member = snapshot.members.find((item) => item.userId === target.userId);
    return member && member.userId !== viewerId ? [{ key, target, member }] : [];
  });
}

export function bellReshareCards(
  groups: Record<string, GroupSnapshot | null | undefined>,
  viewerId: string | undefined,
  state: ReshareState,
): ReshareCard[] {
  return Object.keys(state.pendingReshares).flatMap((groupId) =>
    reshareCardsOf(groupId, groups[groupId], viewerId, state).filter(
      (card) => state.reshareActions[card.key] !== "done",
    ),
  );
}

export const useKeyStore = create<KeyState>()((set) => ({
  ...INITIAL,
  setStatus: (status) => set({ status }),
  setSupportFailures: (supportFailures) => set({ supportFailures }),
  setUserId: (userId) => set({ userId }),
  setAccount: (account) => set({ account }),
  setLockedGroupIds: (lockedGroupIds) =>
    set((state) => (sameIds(state.lockedGroupIds, lockedGroupIds) ? state : { lockedGroupIds })),
  setRotationRequiredGroupIds: (rotationRequiredGroupIds) =>
    set((state) => (
      sameIds(state.rotationRequiredGroupIds, rotationRequiredGroupIds) ? state : { rotationRequiredGroupIds }
    )),
  setPendingReshares: (pendingReshares) =>
    set((state) => (samePending(state.pendingReshares, pendingReshares) ? state : { pendingReshares })),
  setChangedIdentities: (changedIdentities) => set({ changedIdentities }),
  setDeviceApprovalRequests: (deviceApprovalRequests) => set({ deviceApprovalRequests }),
  setBackupOfferGroupId: (backupOfferGroupId) => set({ backupOfferGroupId }),
  setDurableStorageDenied: (durableStorageDenied) => set({ durableStorageDenied }),
  setGroupEpochs: (groupEpochs) => set({ groupEpochs }),
  reset: () => set({ ...INITIAL }),
  setReshareAction: (key, action) =>
    set((state) => ({ reshareActions: { ...state.reshareActions, [key]: action } })),
  clearReshareAction: (key) =>
    set((state) => ({
      reshareActions: Object.fromEntries(
        Object.entries(state.reshareActions).filter(([candidate]) => candidate !== key),
      ),
    })),
  setRotationBlocker: (groupId, blocker) =>
    set((state) => {
      if (blocker === null) {
        if (!(groupId in state.rotationBlockers)) return state;
        return {
          rotationBlockers: Object.fromEntries(
            Object.entries(state.rotationBlockers).filter(([candidate]) => candidate !== groupId),
          ),
        };
      }
      if (sameBlocker(state.rotationBlockers[groupId], blocker)) return state;
      return { rotationBlockers: { ...state.rotationBlockers, [groupId]: blocker } };
    }),
}));

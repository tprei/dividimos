"use client";

import { create } from "zustand";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type { E2eeSupportFailure } from "@/keys/infrastructure/browser-support";
import type { DeviceApprovalRow } from "../infrastructure/device-approval-rpc";
import type { RotationBlocker } from "@/keys/application/rotate-group-key";
import type { KeyStoreStatus } from "@/keys/domain/key-status";
import { equalBytes } from "@/shared/kernel/bytes";

type KeyStateData = {
  status: KeyStoreStatus;
  supportFailures: readonly E2eeSupportFailure[];
  userId: string | null;
  account: UnlockedAccount | null;
  lockedGroupIds: string[];
  rotationRequiredGroupIds: string[];
  rotationBlockers: Record<string, RotationBlocker>;
  deviceApprovalRequests: DeviceApprovalRow[];
  backupOfferGroupId: string | null;
  durableStorageDenied: boolean;
  groupEpochs: Record<string, number>;
  openedEpochs: number;
};

export type KeyState = KeyStateData & {
  setStatus: (status: KeyStoreStatus) => void;
  setSupportFailures: (failures: readonly E2eeSupportFailure[]) => void;
  setUserId: (userId: string | null) => void;
  setAccount: (account: UnlockedAccount | null) => void;
  setLockedGroupIds: (groupIds: string[]) => void;
  setRotationRequiredGroupIds: (groupIds: string[]) => void;
  setRotationBlocker: (groupId: string, blocker: RotationBlocker | null) => void;
  setDeviceApprovalRequests: (rows: DeviceApprovalRow[]) => void;
  setBackupOfferGroupId: (groupId: string | null) => void;
  setDurableStorageDenied: (denied: boolean) => void;
  setGroupEpochs: (groupEpochs: Record<string, number>) => void;
  countOpenedEpoch: () => void;
  reset: () => void;
};

const INITIAL: KeyStateData = {
  status: "unknown",
  supportFailures: [],
  userId: null,
  account: null,
  lockedGroupIds: [],
  rotationRequiredGroupIds: [],
  rotationBlockers: {},
  deviceApprovalRequests: [],
  backupOfferGroupId: null,
  durableStorageDenied: false,
  groupEpochs: {},
  openedEpochs: 0,
};

export function accountReplaced(before: UnlockedAccount | null, after: UnlockedAccount | null): boolean {
  if (before === null || before === after) return false;
  return (
    after === null ||
    before.userId !== after.userId ||
    before.generation !== after.generation ||
    !equalBytes(before.identityPublicRaw, after.identityPublicRaw)
  );
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function sameBlocker(left: RotationBlocker | undefined, right: RotationBlocker): boolean {
  return left?.code === right.code && left.memberId === right.memberId;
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
    set((state) =>
      sameIds(state.rotationRequiredGroupIds, rotationRequiredGroupIds) ? state : { rotationRequiredGroupIds },
    ),
  setDeviceApprovalRequests: (deviceApprovalRequests) => set({ deviceApprovalRequests }),
  setBackupOfferGroupId: (backupOfferGroupId) => set({ backupOfferGroupId }),
  setDurableStorageDenied: (durableStorageDenied) => set({ durableStorageDenied }),
  setGroupEpochs: (groupEpochs) => set({ groupEpochs }),
  countOpenedEpoch: () => set((state) => ({ openedEpochs: state.openedEpochs + 1 })),
  reset: () => set({ ...INITIAL }),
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

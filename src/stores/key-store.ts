"use client";

import { create } from "zustand";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";

export type KeyStoreStatus = "unknown" | "unsupported" | "needs_unlock" | "unlocking" | "ready";

export type PendingReshare = { userId: string; generation: number };

export type ChangedIdentity = { generation: number; endorsed: boolean };

type KeyStateData = {
  status: KeyStoreStatus;
  userId: string | null;
  account: UnlockedAccount | null;
  lockedGroupIds: string[];
  rotationRequiredGroupIds: string[];
  pendingReshares: Record<string, PendingReshare[]>;
  changedIdentities: Record<string, ChangedIdentity>;
};

type KeyState = KeyStateData & {
  setStatus: (status: KeyStoreStatus) => void;
  setUserId: (userId: string | null) => void;
  setAccount: (account: UnlockedAccount | null) => void;
  setLockedGroupIds: (groupIds: string[]) => void;
  setRotationRequiredGroupIds: (groupIds: string[]) => void;
  setPendingReshares: (pending: Record<string, PendingReshare[]>) => void;
  setChangedIdentities: (changed: Record<string, ChangedIdentity>) => void;
  reset: () => void;
};

const INITIAL: KeyStateData = {
  status: "unknown",
  userId: null,
  account: null,
  lockedGroupIds: [],
  rotationRequiredGroupIds: [],
  pendingReshares: {},
  changedIdentities: {},
};

export const useKeyStore = create<KeyState>()((set) => ({
  ...INITIAL,
  setStatus: (status) => set({ status }),
  setUserId: (userId) => set({ userId }),
  setAccount: (account) => set({ account }),
  setLockedGroupIds: (lockedGroupIds) => set({ lockedGroupIds }),
  setRotationRequiredGroupIds: (rotationRequiredGroupIds) => set({ rotationRequiredGroupIds }),
  setPendingReshares: (pendingReshares) => set({ pendingReshares }),
  setChangedIdentities: (changedIdentities) => set({ changedIdentities }),
  reset: () => set({ ...INITIAL }),
}));

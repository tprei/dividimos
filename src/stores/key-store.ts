"use client";

import { create } from "zustand";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import type { GroupMember, GroupSnapshot } from "@/types/ledger";

export type KeyStoreStatus = "unknown" | "unsupported" | "needs_unlock" | "unlocking" | "ready";

export type PendingReshare = { userId: string; generation: number };

export type ChangedIdentity = { generation: number; endorsed: boolean };

export type ReshareActionState = "busy" | "done" | "error";

export type ReshareTarget = { groupId: string; userId: string; generation: number };

type KeyStateData = {
  status: KeyStoreStatus;
  userId: string | null;
  account: UnlockedAccount | null;
  lockedGroupIds: string[];
  rotationRequiredGroupIds: string[];
  pendingReshares: Record<string, PendingReshare[]>;
  changedIdentities: Record<string, ChangedIdentity>;
  reshareActions: Record<string, ReshareActionState>;
};

type KeyState = KeyStateData & {
  setStatus: (status: KeyStoreStatus) => void;
  setUserId: (userId: string | null) => void;
  setAccount: (account: UnlockedAccount | null) => void;
  setLockedGroupIds: (groupIds: string[]) => void;
  setRotationRequiredGroupIds: (groupIds: string[]) => void;
  setPendingReshares: (pending: Record<string, PendingReshare[]>) => void;
  setChangedIdentities: (changed: Record<string, ChangedIdentity>) => void;
  setReshareAction: (key: string, action: ReshareActionState) => void;
  clearReshareAction: (key: string) => void;
  clearDoneReshares: (groupId: string) => void;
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
  reshareActions: {},
};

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
  setUserId: (userId) => set({ userId }),
  setAccount: (account) => set({ account }),
  setLockedGroupIds: (lockedGroupIds) => set({ lockedGroupIds }),
  setRotationRequiredGroupIds: (rotationRequiredGroupIds) => set({ rotationRequiredGroupIds }),
  setPendingReshares: (pendingReshares) => set({ pendingReshares }),
  setChangedIdentities: (changedIdentities) => set({ changedIdentities }),
  reset: () => set({ ...INITIAL }),
  setReshareAction: (key, action) =>
    set((state) => ({ reshareActions: { ...state.reshareActions, [key]: action } })),
  clearReshareAction: (key) =>
    set((state) => ({
      reshareActions: Object.fromEntries(
        Object.entries(state.reshareActions).filter(([candidate]) => candidate !== key),
      ),
    })),
  clearDoneReshares: (groupId) =>
    set((state) => ({
      reshareActions: Object.fromEntries(
        Object.entries(state.reshareActions).filter(
          ([key, action]) => action !== "done" || !key.startsWith(`${groupId}:`),
        ),
      ),
    })),
}));

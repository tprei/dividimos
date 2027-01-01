import { beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { loadRoomGroup } from "./load-room-group";

const { calls } = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/keys/application/unlock-account", () => ({
  ensureSessionAccountKeys: async () => {
    calls.push("account");
  },
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: async () => {
    calls.push("keys");
  },
}));
vi.mock("@/groups/application/load-group", () => ({
  loadGroup: async (groupId: string) => {
    calls.push(groupId);
  },
}));

beforeEach(() => {
  calls.splice(0);
  useAppStore.getState().reset();
});

it("reads the keys first, because a group read without them shows no guests", async () => {
  useAppStore.setState({ ledgerRead: { g1: { kind: "ready", lastSeq: 4 } } });

  await loadRoomGroup("g1");

  expect(calls).toEqual(["account", "keys", "g1"]);
});

it.each([
  { kind: "locked", blockedAtSeq: null },
  { kind: "error", code: "network" },
] as const)("is not a read while the group's bills are $kind", async (ledgerRead) => {
  useAppStore.setState({ ledgerRead: { g1: ledgerRead } });

  await expect(loadRoomGroup("g1")).rejects.toMatchObject({ code: "group_locked" });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { updateProfile } from "./update-profile";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));
vi.mock("@/shared/backend/rpc", () => ({ rpc: rpcMock }));

const me: Me = {
  id: "u1",
  name: "Ana Souza",
  handle: "ana",
  email: "ana@test.com",
  avatarUrl: null,
  isBot: false,
  onboarded: true,
  notificationPreferences: {},
};

beforeEach(() => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
});

describe("updateProfile", () => {
  it.each([
    ["handle", { handle: "ana_um" }, { handle: "ana_dois" }],
    ["name", { name: "Ana Um" }, { name: "Ana Dois" }],
  ])("ignores a reply to an older %s save that arrives after the newer one", async (_, older, newer) => {
    const first = Promise.withResolvers<Me>();
    const second = Promise.withResolvers<Me>();
    rpcMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const olderSave = updateProfile(older);
    const newerSave = updateProfile(newer);
    second.resolve({ ...me, ...newer });
    await newerSave;
    first.resolve({ ...me, ...older });
    await olderSave;

    expect(useAppStore.getState().me).toEqual({ ...me, ...newer });
  });
});

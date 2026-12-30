import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/people/domain/person";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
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
  ])("sends a newer %s only after the older one was answered", async (_, older, newer) => {
    const first = Promise.withResolvers<Me>();
    const second = Promise.withResolvers<Me>();
    rpcMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const olderSave = updateProfile(older);
    const newerSave = updateProfile(newer);
    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    first.resolve({ ...me, ...older });
    await olderSave;
    expect(useAppStore.getState().me).toEqual({ ...me, ...newer });

    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    second.resolve({ ...me, ...newer });
    await newerSave;
    expect(useAppStore.getState().me).toEqual({ ...me, ...newer });
  });

  it("still sends the newer save when the older one fails", async () => {
    rpcMock
      .mockRejectedValueOnce(new RequestError("handle_taken"))
      .mockResolvedValueOnce({ ...me, handle: "ana_dois" });

    const olderSave = updateProfile({ handle: "ana_um" });
    const newerSave = updateProfile({ handle: "ana_dois" });

    await expect(olderSave).rejects.toMatchObject({ code: "handle_taken" });
    await newerSave;
    expect(useAppStore.getState().me).toEqual({ ...me, handle: "ana_dois" });
  });

  it("does not send a waiting save after the account changed", async () => {
    const first = Promise.withResolvers<Me>();
    rpcMock.mockReturnValueOnce(first.promise);

    const olderSave = updateProfile({ handle: "ana_um" });
    const newerSave = updateProfile({ handle: "ana_dois" });
    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    startNewSession();
    first.resolve({ ...me, handle: "ana_um" });
    await olderSave;

    await expect(newerSave).rejects.toMatchObject({ code: "unauthenticated" });
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});

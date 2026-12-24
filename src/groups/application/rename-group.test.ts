import { beforeEach, describe, expect, it, vi } from "vitest";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { renameGroup } from "./rename-group";

const mocks = vi.hoisted(() => ({
  groupProfileAtCurrentEpoch: vi.fn(),
  loadGroup: vi.fn(),
  photoAtEpoch: vi.fn(),
  setGroupProfile: vi.fn(),
}));

vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: async <T>(_groupId: string, write: () => Promise<T>) => write(),
}));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("./group-profile", () => ({
  groupProfileAtCurrentEpoch: mocks.groupProfileAtCurrentEpoch,
  photoAtEpoch: mocks.photoAtEpoch,
  setGroupProfile: mocks.setGroupProfile,
}));

const PHOTO = { photoId: "photo-1", jpeg: new Uint8Array([0xff, 0xd8, 0xff]) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.groupProfileAtCurrentEpoch.mockResolvedValue({
    wire: { epoch: 2, revision: 7, ct: "\\x0102" },
    value: { v: 1, name: "Viagem", avatar: { kind: "photo", photoId: "photo-1" } },
  });
  mocks.photoAtEpoch.mockResolvedValue(PHOTO);
});

describe("renameGroup", () => {
  it("writes the new name with the picture the group already has", async () => {
    await renameGroup("g-1", "Viagem pra Paraty");

    expect(mocks.setGroupProfile).toHaveBeenCalledExactlyOnceWith({
      groupId: "g-1",
      expectedRevision: 7,
      value: { v: 1, name: "Viagem pra Paraty", avatar: { kind: "photo", photoId: "photo-1" } },
      photo: PHOTO,
    });
    expect(mocks.loadGroup).toHaveBeenCalledWith("g-1");
  });

  it("reads the group again and retries once when someone else edited it", async () => {
    mocks.setGroupProfile.mockRejectedValueOnce(new RequestError("stale_version"));

    await renameGroup("g-1", "Paraty");

    expect(mocks.groupProfileAtCurrentEpoch).toHaveBeenCalledTimes(2);
    expect(mocks.setGroupProfile).toHaveBeenCalledTimes(2);
    expect(mocks.loadGroup).toHaveBeenCalledWith("g-1");
  });

  it("does not refresh when the session changed while the write was in flight", async () => {
    mocks.setGroupProfile.mockImplementation(async () => startNewSession());

    await expect(renameGroup("g-1", "Paraty")).rejects.toMatchObject({ code: "unauthenticated" });
    expect(mocks.loadGroup).not.toHaveBeenCalled();
  });
});

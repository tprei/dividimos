import { beforeEach, describe, expect, it, vi } from "vitest";
import { GROUP_PHOTO_MAX_BYTES } from "@/groups/infrastructure/group-profile-format";
import { LedgerError } from "@/shared/kernel/request-error";
import { updateGroupAvatar } from "./change-group-photo";

const mocks = vi.hoisted(() => {
  class MockImagePolicyError extends Error {}
  return {
    ImagePolicyError: MockImagePolicyError,
    compressImage: vi.fn(),
    generation: { value: 1 },
    groupProfileAtCurrentEpoch: vi.fn(),
    refreshGroup: vi.fn(),
    setGroupProfile: vi.fn(),
  };
});

vi.mock("@/shared/device/compress-image", () => ({
  compressImage: mocks.compressImage,
  ImagePolicyError: mocks.ImagePolicyError,
}));
vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => mocks.generation.value,
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: async <T>(_groupId: string, write: () => Promise<T>) => write(),
}));
vi.mock("@/groups/application/refresh-group", () => ({
  refreshGroup: mocks.refreshGroup,
}));
vi.mock("./group-profile", () => ({
  groupProfileAtCurrentEpoch: mocks.groupProfileAtCurrentEpoch,
  setGroupProfile: mocks.setGroupProfile,
}));

const current = {
  wire: { epoch: 1, revision: 3, ct: "\\x0102" },
  value: { v: 1, name: "Viagem", avatar: { kind: "initials" } },
};

function photoFile(): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff])], "foto.jpg", { type: "image/jpeg" });
}

function compressed(bytes: Uint8Array) {
  return { arrayBuffer: async () => bytes.buffer };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generation.value = 1;
  mocks.groupProfileAtCurrentEpoch.mockResolvedValue(current);
  mocks.setGroupProfile.mockResolvedValue(undefined);
  mocks.refreshGroup.mockResolvedValue(undefined);
});

describe("updateGroupAvatar", () => {
  it("writes an emoji avatar at the next revision and refreshes the group", async () => {
    await updateGroupAvatar("g-1", { kind: "emoji", emoji: "🏠" });

    expect(mocks.setGroupProfile).toHaveBeenCalledWith({
      groupId: "g-1",
      expectedRevision: 3,
      value: { v: 1, name: "Viagem", avatar: { kind: "emoji", emoji: "🏠" } },
      photo: null,
    });
    expect(mocks.refreshGroup).toHaveBeenCalledWith("g-1");
  });

  it("compresses a photo and writes it under a fresh photo id", async () => {
    mocks.compressImage.mockResolvedValue(compressed(new Uint8Array([0xff, 0xd8, 0xff, 1])));

    await updateGroupAvatar("g-1", { kind: "photo", file: photoFile() });

    const call = mocks.setGroupProfile.mock.calls[0][0];
    expect(call.value.avatar).toEqual({ kind: "photo", photoId: call.photo.photoId });
    expect(call.photo).toEqual({
      photoId: expect.any(String),
      jpeg: new Uint8Array([0xff, 0xd8, 0xff, 1]),
    });
  });

  it("refuses a photo that stays above the group limit after compression", async () => {
    mocks.compressImage.mockResolvedValue(compressed(new Uint8Array(GROUP_PHOTO_MAX_BYTES + 1)));

    await expect(updateGroupAvatar("g-1", { kind: "photo", file: photoFile() })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "A foto ficou grande demais depois de comprimir. Escolha uma imagem menor.",
    });
    expect(mocks.compressImage).toHaveBeenCalledTimes(3);
    expect(mocks.setGroupProfile).not.toHaveBeenCalled();
  });

  it("maps an image policy failure to the photo copy", async () => {
    mocks.compressImage.mockRejectedValue(new mocks.ImagePolicyError("too large"));

    await expect(updateGroupAvatar("g-1", { kind: "photo", file: photoFile() })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "A foto é grande demais. Escolha uma menor.",
    });
  });

  it("maps any other preparation failure to the generic photo copy", async () => {
    mocks.compressImage.mockRejectedValue(new Error("decode failed"));

    await expect(updateGroupAvatar("g-1", { kind: "photo", file: photoFile() })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Não deu para preparar essa foto. Tente outra.",
    });
  });

  it("refuses avatar changes for direct conversations", async () => {
    mocks.groupProfileAtCurrentEpoch.mockRejectedValue(new LedgerError("invalid_operation"));

    await expect(updateGroupAvatar("g-1", { kind: "initials" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Não dá para definir avatar de uma conversa direta.",
    });
    expect(mocks.setGroupProfile).not.toHaveBeenCalled();
  });

  it("does not refresh when the session changed while the write was in flight", async () => {
    mocks.setGroupProfile.mockImplementation(async () => {
      mocks.generation.value = 2;
    });

    await expect(updateGroupAvatar("g-1", { kind: "initials" })).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(mocks.refreshGroup).not.toHaveBeenCalled();
  });
});

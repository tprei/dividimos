import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import {
  openGroupPhoto,
  openGroupProfile,
  sealGroupPhoto,
  sealGroupProfile,
} from "@/groups/infrastructure/group-profile-format";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { renameGroup } from "./rename-group";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(),
}));
vi.mock("@/shared/backend/rpc", () => ({ rpc: mocks.rpc, rpcVoid: mocks.rpcVoid }));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: mocks.currentEpochKey,
  requestGroupKeys: vi.fn(),
}));
vi.mock("@/keys/application/epoch-keys", () => ({ epochKey: mocks.epochKey }));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: async <T>(_groupId: string, write: () => Promise<T>) => write(),
}));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: vi.fn() }));

const GROUP_ID = "0f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f";
const OLD_PHOTO = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const NEW_PHOTO = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const OLD_JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0x49, 0x46);
const NEW_JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4e, 0x45, 0x57, 0x21);

beforeEach(() => vi.resetAllMocks());

describe("renameGroup while the photo is replaced", () => {
  it("writes the new name with the new photo", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    mocks.currentEpochKey.mockResolvedValue({ epoch: 1, key });
    mocks.epochKey.mockResolvedValue(key);

    async function stored(revision: number, photoId: string, jpeg: Uint8Array) {
      const profile = await sealGroupProfile({
        groupId: GROUP_ID,
        epoch: 1,
        revision,
        key,
        value: { v: 1, name: "Viagem", avatar: { kind: "photo", photoId } },
      });
      const photo = await sealGroupPhoto({ groupId: GROUP_ID, epoch: 1, photoId, key, bytes: jpeg });
      return { wire: { epoch: 1, revision, ct: toPgBytea(profile) }, photoId, photo: toPgBytea(photo) };
    }
    const before = await stored(1, OLD_PHOTO, OLD_JPEG);
    const after = await stored(2, NEW_PHOTO, NEW_JPEG);
    let server = before;
    mocks.rpc.mockImplementation(async (name: string, args: { p_photo_id?: string }) => {
      if (name === "get_group_ledger_metadata") {
        const { wire } = server;
        server = after;
        return wire;
      }
      return args.p_photo_id === server.photoId ? server.photo : null;
    });

    await renameGroup(GROUP_ID, "Paraty");

    expect(mocks.rpcVoid).toHaveBeenCalledOnce();
    const written = mocks.rpcVoid.mock.calls[0][1];
    expect(written.p_expected_profile_revision).toBe(2);
    await expect(
      openGroupProfile({ groupId: GROUP_ID, epoch: 1, revision: 3, key, ct: fromPgBytea(written.p_profile_ct) }),
    ).resolves.toEqual({ v: 1, name: "Paraty", avatar: { kind: "photo", photoId: NEW_PHOTO } });
    await expect(
      openGroupPhoto({ groupId: GROUP_ID, epoch: 1, photoId: NEW_PHOTO, key, ct: fromPgBytea(written.p_photo_ct) }),
    ).resolves.toEqual(NEW_JPEG);
  });
});

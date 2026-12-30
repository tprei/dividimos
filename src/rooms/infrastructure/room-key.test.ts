import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { equalBytes } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  openRoomGroupKey,
  openRoomGuestKeyring,
  openRoomOwnerKey,
  roomGroupKeyAad,
  sealRoomGroupKey,
  sealRoomGuestKeyring,
  sealRoomOwnerKey,
} from "./room-key";
import { parseRoomLinkFragment, roomLinkFragment } from "../domain/room-fragment";

const randomKey = generateSymmetricKeyBytes;

const ROOM_ID = "44444444-4444-4444-8444-444444444444";
const HOST_ID = "55555555-5555-4555-8555-555555555555";
const GROUP_ID = "66666666-6666-4666-8666-666666666666";
const JOIN_TOKEN = `armj1_${"A".repeat(43)}`;

describe("room key wraps", () => {
  it("round-trips the owner wrap under the host's self-data key", async () => {
    const roomKey = randomKey();
    const ownerKey = await importAeadKey(randomKey());
    const ct = await sealRoomOwnerKey({ roomId: ROOM_ID, hostUserId: HOST_ID, roomKey, ownerKey });

    expect(equalBytes(await openRoomOwnerKey({ roomId: ROOM_ID, hostUserId: HOST_ID, ownerKey, ct }), roomKey)).toBe(
      true,
    );
  });

  it("round-trips the group wrap under the group epoch key", async () => {
    const roomKey = randomKey();
    const epochKey = await importAeadKey(randomKey());
    const ct = await sealRoomGroupKey({ roomId: ROOM_ID, groupId: GROUP_ID, epoch: 3, roomKey, epochKey });

    expect(
      equalBytes(await openRoomGroupKey({ roomId: ROOM_ID, groupId: GROUP_ID, epoch: 3, epochKey, ct }), roomKey),
    ).toBe(true);
  });

  it("binds each wrap to its room, host, group and epoch", async () => {
    const roomKey = randomKey();
    const ownerKey = await importAeadKey(randomKey());
    const epochKey = await importAeadKey(randomKey());
    const ownerCt = await sealRoomOwnerKey({ roomId: ROOM_ID, hostUserId: HOST_ID, roomKey, ownerKey });
    const groupCt = await sealRoomGroupKey({ roomId: ROOM_ID, groupId: GROUP_ID, epoch: 3, roomKey, epochKey });

    await expect(
      openRoomOwnerKey({
        roomId: "77777777-7777-4777-8777-777777777777",
        hostUserId: HOST_ID,
        ownerKey,
        ct: ownerCt,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(
      openRoomOwnerKey({
        roomId: ROOM_ID,
        hostUserId: "88888888-8888-4888-8888-888888888888",
        ownerKey,
        ct: ownerCt,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(
      openRoomOwnerKey({
        roomId: ROOM_ID,
        hostUserId: HOST_ID,
        ownerKey: await importAeadKey(randomKey()),
        ct: ownerCt,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(
      openRoomGroupKey({
        roomId: ROOM_ID,
        groupId: GROUP_ID,
        epoch: 4,
        epochKey,
        ct: groupCt,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(
      openRoomGroupKey({
        roomId: ROOM_ID,
        groupId: "99999999-9999-4999-8999-999999999999",
        epoch: 3,
        epochKey,
        ct: groupCt,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("refuses non-32-byte room keys and non-epoch scopes", async () => {
    const ownerKey = await importAeadKey(randomKey());
    await expect(
      sealRoomOwnerKey({ roomId: ROOM_ID, hostUserId: HOST_ID, roomKey: new Uint8Array(31), ownerKey }),
    ).rejects.toBeInstanceOf(CryptoError);
    expect(() => roomGroupKeyAad(ROOM_ID, GROUP_ID, 0)).toThrow(CryptoError);
    expect(() => roomGroupKeyAad(ROOM_ID, GROUP_ID, 1.5)).toThrow(CryptoError);
  });
});

describe("room link fragment", () => {
  it("carries the join token and the base64url room key together", () => {
    const roomKey = randomKey();
    const fragment = roomLinkFragment(JOIN_TOKEN, roomKey);
    expect(fragment).toMatch(/^armj1_[A-Za-z0-9_-]{43}~[A-Za-z0-9_-]{43}$/);

    const parsed = parseRoomLinkFragment(fragment);
    expect(parsed.joinToken).toBe(JOIN_TOKEN);
    expect(equalBytes(parsed.roomKey, roomKey)).toBe(true);
  });

  it("refuses fragments without a token, separator or 32-byte key", () => {
    for (const fragment of [JOIN_TOKEN, "armj1_short", `${JOIN_TOKEN}~`, `${JOIN_TOKEN}~AAAA`, ""]) {
      expect(() => parseRoomLinkFragment(fragment), fragment).toThrow(CryptoError);
    }
    expect(() => roomLinkFragment("armm1_" + "A".repeat(43), randomKey())).toThrow(CryptoError);
    expect(() => roomLinkFragment(JOIN_TOKEN, generateSymmetricKeyBytes().slice(0, 16))).toThrow(CryptoError);
  });
});

describe("room guest keyring", () => {
  it("opens only for its room and group at the epoch it was sealed for", async () => {
    const roomKey = randomKey();
    const epochs = [
      { epoch: 1, key: randomKey() },
      { epoch: 2, key: randomKey() },
    ];
    const ct = await sealRoomGuestKeyring({ roomId: ROOM_ID, groupId: GROUP_ID, roomKey, epochs });

    const opened = await openRoomGuestKeyring({ roomId: ROOM_ID, groupId: GROUP_ID, epoch: 2, roomKey, ct });
    expect(opened.map(({ epoch }) => epoch)).toEqual([1, 2]);
    expect(opened.every(({ key }, index) => equalBytes(key, epochs[index].key))).toBe(true);
    for (const scope of [
      { roomId: ROOM_ID, groupId: GROUP_ID, epoch: 1 },
      { roomId: GROUP_ID, groupId: GROUP_ID, epoch: 2 },
      { roomId: ROOM_ID, groupId: HOST_ID, epoch: 2 },
    ]) {
      await expect(openRoomGuestKeyring({ ...scope, roomKey, ct })).rejects.toMatchObject({ code: "decrypt_failed" });
    }
    await expect(
      openRoomGuestKeyring({ roomId: ROOM_ID, groupId: GROUP_ID, epoch: 2, roomKey: randomKey(), ct }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("refuses keyrings that skip an epoch or carry short keys", async () => {
    for (const epochs of [[], [{ epoch: 2, key: randomKey() }], [{ epoch: 1, key: randomKey().slice(0, 16) }]]) {
      await expect(
        sealRoomGuestKeyring({ roomId: ROOM_ID, groupId: GROUP_ID, roomKey: randomKey(), epochs }),
      ).rejects.toBeInstanceOf(CryptoError);
    }
  });
});

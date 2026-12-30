import { describe, expect, it } from "vitest";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "./encryption";
import { toHex } from "@/shared/kernel/bytes";
import { openInviteKeyring, sealInviteKeyring } from "./invite-keyring";
import { inviteKeyringAad, keyringPayloadBytes } from "./labels";

const GROUP = "33333333-3333-4333-8333-333333333333";
const OTHER_GROUP = "44444444-4444-4444-8444-444444444444";

function epoch(epoch: number) {
  return { epoch, key: generateSymmetricKeyBytes() };
}

describe("invite keyring", () => {
  it("opens every epoch key with the link key it was sealed under", async () => {
    const keys = [epoch(1), epoch(2), epoch(3)];
    const { linkKey, sealed } = await sealInviteKeyring(GROUP, keys);

    const opened = await openInviteKeyring(GROUP, linkKey, sealed);

    expect(opened.map((entry) => [entry.epoch, toHex(entry.key)])).toEqual(
      keys.map((entry) => [entry.epoch, toHex(entry.key)]),
    );
  });

  it("seals under the link key it is given", async () => {
    const given = generateSymmetricKeyBytes();
    const { linkKey, sealed } = await sealInviteKeyring(GROUP, [epoch(1)], given);

    expect(linkKey).toBe(given);
    await expect(openInviteKeyring(GROUP, given, sealed)).resolves.toHaveLength(1);
  });

  it("refuses another link key, another group, or a flipped byte", async () => {
    const { linkKey, sealed } = await sealInviteKeyring(GROUP, [epoch(1)]);
    const flipped = sealed.slice();
    flipped[flipped.length - 1] ^= 0x01;

    await expect(openInviteKeyring(GROUP, generateSymmetricKeyBytes(), sealed)).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openInviteKeyring(OTHER_GROUP, linkKey, sealed)).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openInviteKeyring(GROUP, linkKey, flipped)).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("refuses a payload that names another group under this group's binding", async () => {
    const linkKey = generateSymmetricKeyBytes();
    const sealed = await aeadSeal(
      await importAeadKey(linkKey),
      keyringPayloadBytes(OTHER_GROUP, [epoch(1)]),
      inviteKeyringAad(GROUP),
    );
    await expect(openInviteKeyring(GROUP, linkKey, sealed)).rejects.toMatchObject({ code: "malformed" });
  });

  it("refuses epochs that are missing, start late, skip, or carry short keys", async () => {
    await expect(sealInviteKeyring(GROUP, [])).rejects.toMatchObject({ code: "malformed" });
    await expect(sealInviteKeyring(GROUP, [epoch(2)])).rejects.toMatchObject({ code: "malformed" });
    await expect(sealInviteKeyring(GROUP, [epoch(1), epoch(3)])).rejects.toMatchObject({ code: "malformed" });
    await expect(sealInviteKeyring(GROUP, [{ epoch: 1, key: new Uint8Array(16) }])).rejects.toMatchObject({
      code: "malformed",
    });
  });
});

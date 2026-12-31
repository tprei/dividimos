import { describe, expect, it } from "vitest";
import { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, toBase64Url, utf8 } from "@/shared/kernel/bytes";
import type { CryptoErrorCode } from "@/shared/kernel/crypto-error";
import { expectCryptoError } from "@/test/crypto";
import {
  GROUP_PHOTO_CT_MAX_BYTES,
  GROUP_PHOTO_MAX_BYTES,
  GROUP_PROFILE_CT_MAX_BYTES,
  INVITE_PROFILE_CT_MAX_BYTES,
  openGroupPhoto,
  openGroupProfile,
  openInviteProfile,
  sealGroupPhoto,
  sealGroupProfile,
  sealInviteProfile,
} from "./group-profile-format";
import { type GroupProfileV1, type InviteProfileV1 } from "../domain/group-profile";

const GROUP_ID = "0f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f";
const OTHER_GROUP_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PHOTO_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const OTHER_PHOTO_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const EPOCH = 3;
const REVISION = 7;
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0x49, 0x46);
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const PROFILE_FIELDS = [GROUP_ID, EPOCH, REVISION];
const PHOTO_FIELDS = [GROUP_ID, EPOCH, PHOTO_ID];
const INVITE_FIELDS = [GROUP_ID, EPOCH, REVISION];

const aeadKey = async (): Promise<CryptoKey> => importAeadKey(generateSymmetricKeyBytes());

const forge = (
  k: CryptoKey,
  fields: readonly (string | number)[],
  plaintext: Uint8Array,
  label = "group-profile",
): Promise<Uint8Array> => aeadSeal(k, plaintext, encodeFields(label, fields));

const profileVariants = (): GroupProfileV1[] => [
  { v: 1, name: "Churrasco", avatar: { kind: "initials" } },
  { v: 1, name: "Praia", avatar: { kind: "emoji", emoji: "🏖️" } },
  { v: 1, name: "Churrasco", avatar: { kind: "photo", photoId: PHOTO_ID } },
];

const inviteVariants = (): InviteProfileV1[] => [
  { v: 1, name: "Convida", avatar: { kind: "initials" } },
  { v: 1, name: "Convida", avatar: { kind: "emoji", emoji: "🐱" } },
  { v: 1, name: "Convida", avatar: { kind: "photo", jpeg: toBase64Url(JPEG) } },
];

const sealProfile = (
  k: CryptoKey,
  value: GroupProfileV1,
  groupId = GROUP_ID,
  epoch = EPOCH,
  revision = REVISION,
): Promise<Uint8Array> => sealGroupProfile({ groupId, epoch, revision, key: k, value });
const openProfile = (
  k: CryptoKey,
  ct: Uint8Array,
  groupId = GROUP_ID,
  epoch = EPOCH,
  revision = REVISION,
): Promise<GroupProfileV1> => openGroupProfile({ groupId, epoch, revision, key: k, ct });
const sealPhoto = (
  k: CryptoKey,
  bytes: Uint8Array,
  groupId = GROUP_ID,
  epoch = EPOCH,
  photoId = PHOTO_ID,
): Promise<Uint8Array> => sealGroupPhoto({ groupId, epoch, photoId, key: k, bytes });
const openPhoto = (
  k: CryptoKey,
  ct: Uint8Array,
  groupId = GROUP_ID,
  epoch = EPOCH,
  photoId = PHOTO_ID,
): Promise<Uint8Array> => openGroupPhoto({ groupId, epoch, photoId, key: k, ct });
const sealInvite = (
  k: CryptoKey,
  value: InviteProfileV1,
  groupId = GROUP_ID,
  epoch = EPOCH,
  revision = REVISION,
): Promise<Uint8Array> => sealInviteProfile({ groupId, profileEpoch: epoch, profileRevision: revision, key: k, value });
const openInvite = (
  k: CryptoKey,
  ct: Uint8Array,
  groupId = GROUP_ID,
  epoch = EPOCH,
  revision = REVISION,
): Promise<InviteProfileV1> =>
  openInviteProfile({ groupId, profileEpoch: epoch, profileRevision: revision, key: k, ct });

describe("group profile", () => {
  it("round-trips every avatar variant within the capsule bound", async () => {
    const k = await aeadKey();
    for (const value of profileVariants()) {
      const ct = await sealProfile(k, value);
      expect(ct.length).toBeLessThanOrEqual(GROUP_PROFILE_CT_MAX_BYTES);
      await expect(openProfile(k, ct)).resolves.toEqual(value);
    }
  });

  it("emits canonical v1 JSON with deterministic key order", async () => {
    const k = await aeadKey();
    const [initials, emoji, photo] = profileVariants();
    const aad = encodeFields("group-profile", PROFILE_FIELDS);
    expect(fromUtf8(await aeadOpen(k, await sealProfile(k, initials), aad))).toBe(
      '{"v":1,"name":"Churrasco","avatar":{"kind":"initials"}}',
    );
    expect(fromUtf8(await aeadOpen(k, await sealProfile(k, emoji), aad))).toBe(
      '{"v":1,"name":"Praia","avatar":{"kind":"emoji","emoji":"🏖️"}}',
    );
    expect(fromUtf8(await aeadOpen(k, await sealProfile(k, photo), aad))).toBe(
      `{"v":1,"name":"Churrasco","avatar":{"kind":"photo","photoId":"${PHOTO_ID}"}}`,
    );
  });

  it("binds the name to 1..80 trimmed scalars without NUL or lone surrogates", async () => {
    const k = await aeadKey();
    const padded: GroupProfileV1 = { v: 1, name: "  Churrasco  ", avatar: { kind: "initials" } };
    await expect(openProfile(k, await sealProfile(k, padded))).resolves.toEqual(padded);
    const wide: GroupProfileV1 = { v: 1, name: "🎁".repeat(80), avatar: { kind: "initials" } };
    await expect(openProfile(k, await sealProfile(k, wide))).resolves.toEqual(wide);
    for (const name of ["a".repeat(81), "   ", "", "time\u0000um", "time\uD800um"]) {
      await expectCryptoError(() => sealProfile(k, { v: 1, name, avatar: { kind: "initials" } }), "malformed");
    }
  });

  it("validates scope scalars, canonical uuids and rejects group/epoch/revision/key/label swaps", async () => {
    const k = await aeadKey();
    const ct = await sealProfile(k, profileVariants()[0]);
    const inviteCt = await sealInvite(k, inviteVariants()[0]);
    const bad = [
      () => openProfile(k, ct, GROUP_ID, 0, REVISION),
      () => openProfile(k, ct, GROUP_ID, EPOCH, 0),
      () => openProfile(k, ct, GROUP_ID, 1.5, REVISION),
      () => openProfile(k, ct, GROUP_ID, 2147483648, REVISION),
      () => openProfile(k, ct, GROUP_ID.toUpperCase(), EPOCH, REVISION),
      () => sealProfile(k, profileVariants()[0], GROUP_ID, EPOCH, 2147483648),
      () => sealPhoto(k, JPEG, GROUP_ID, EPOCH, PHOTO_ID.toUpperCase()),
    ];
    for (const run of bad) await expectCryptoError(run, "malformed");
    const maxed = await sealProfile(k, profileVariants()[0], GROUP_ID, 2147483647, 2147483647);
    await expect(openProfile(k, maxed, GROUP_ID, 2147483647, 2147483647)).resolves.toMatchObject({ v: 1 });
    await expectCryptoError(() => openProfile(k, ct, OTHER_GROUP_ID, EPOCH, REVISION), "decrypt_failed");
    await expectCryptoError(() => openProfile(k, ct, GROUP_ID, EPOCH + 1, REVISION), "decrypt_failed");
    await expectCryptoError(() => openProfile(k, ct, GROUP_ID, EPOCH, REVISION + 1), "decrypt_failed");
    await expectCryptoError(
      async () => openGroupProfile({ groupId: GROUP_ID, epoch: EPOCH, revision: REVISION, key: await aeadKey(), ct }),
      "decrypt_failed",
    );
    await expectCryptoError(() => openProfile(k, inviteCt), "decrypt_failed");
  });

  it("rejects wrong keys, types and noncanonical plaintexts", async () => {
    const k = await aeadKey();
    const cases: readonly (readonly [string, CryptoErrorCode])[] = [
      ['{"name":"x","v":1,"avatar":{"kind":"initials"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"kind":"initials"},"extra":0}', "malformed"],
      ['{"v":1,"name":"x"}', "malformed"],
      ['{"v":1,"name":42,"avatar":{"kind":"initials"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":"initials"}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"kind":"initial"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"kind":"initials","emoji":"⚽"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"kind":"emoji","emoji":"🙂"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"emoji":"⚽","kind":"emoji"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"kind":"photo","jpeg":"AAAA"}}', "malformed"],
      ['{"v":1,"name":"x","avatar":{"kind":"photo","photoId":"NOT-UUID"}}', "malformed"],
      ["plain", "malformed"],
      ['{"v":99,"name":"x","avatar":{"kind":"initials"}}', "unsupported"],
    ];
    for (const [json, code] of cases) {
      await expectCryptoError(async () => openProfile(k, await forge(k, PROFILE_FIELDS, utf8(json))), code);
    }
    const oversize = utf8(`{"v":1,"name":"${"a".repeat(2000)}","avatar":{"kind":"initials"}}`);
    await expectCryptoError(async () => openProfile(k, await forge(k, PROFILE_FIELDS, oversize)), "malformed");
    await expectCryptoError(() => openProfile(k, new Uint8Array(28)), "malformed");
  });

  it("rejects swapped keys and own extra keys", async () => {
    const k = await aeadKey();
    for (const json of [
      '{"__proto__":null,"v":1,"name":"x","avatar":{"kind":"initials"}}',
      '{"v":1,"name":"x","avatar":{"__proto__":null,"kind":"initials"}}',
      '{"name":"x","v":1,"avatar":{"kind":"initials"}}',
    ]) {
      await expectCryptoError(async () => openProfile(k, await forge(k, PROFILE_FIELDS, utf8(json))), "malformed");
    }
  });

  it("accepts irregular whitespace because only key order is canonical", async () => {
    const k = await aeadKey();
    const value = { v: 1, name: "Churrasco", avatar: { kind: "initials" } };
    await expect(openProfile(k, await forge(k, PROFILE_FIELDS, utf8(JSON.stringify(value, null, 2))))).resolves.toEqual(
      value,
    );
  });
});

describe("group photo", () => {
  it("round-trips jpeg bytes and enforces the 128 KiB byte and capsule bounds", async () => {
    const k = await aeadKey();
    const maxBytes = new Uint8Array(GROUP_PHOTO_MAX_BYTES);
    maxBytes.set(JPEG);
    const ct = await sealPhoto(k, maxBytes);
    expect(ct.length).toBe(GROUP_PHOTO_CT_MAX_BYTES);
    await expect(openPhoto(k, ct)).resolves.toEqual(maxBytes);
    const oversize = new Uint8Array(GROUP_PHOTO_MAX_BYTES + 1);
    oversize.set(JPEG);
    await expectCryptoError(() => sealPhoto(k, oversize), "malformed");
    await expectCryptoError(
      async () => openPhoto(k, await forge(k, PHOTO_FIELDS, oversize, "group-photo")),
      "malformed",
    );
    await expectCryptoError(() => openPhoto(k, new Uint8Array(28)), "malformed");
  });

  it("rejects non-jpeg content on seal and on open", async () => {
    const k = await aeadKey();
    await expectCryptoError(() => sealPhoto(k, PNG), "malformed");
    await expectCryptoError(() => sealPhoto(k, Uint8Array.of(0xff, 0xd8)), "malformed");
    await expectCryptoError(() => sealPhoto(k, new Uint8Array(0)), "malformed");
    await expectCryptoError(async () => openPhoto(k, await forge(k, PHOTO_FIELDS, PNG, "group-photo")), "malformed");
    await expectCryptoError(
      async () => openPhoto(k, await forge(k, PHOTO_FIELDS, utf8('{"v":1}'), "group-photo")),
      "malformed",
    );
  });

  it("rejects group, epoch, photo id, key and label swaps", async () => {
    const k = await aeadKey();
    const ct = await sealPhoto(k, JPEG);
    const profileCt = await sealProfile(k, profileVariants()[2]);
    await expectCryptoError(() => openPhoto(k, ct, OTHER_GROUP_ID, EPOCH, PHOTO_ID), "decrypt_failed");
    await expectCryptoError(() => openPhoto(k, ct, GROUP_ID, EPOCH + 1, PHOTO_ID), "decrypt_failed");
    await expectCryptoError(() => openPhoto(k, ct, GROUP_ID, EPOCH, OTHER_PHOTO_ID), "decrypt_failed");
    await expectCryptoError(
      async () => openGroupPhoto({ groupId: GROUP_ID, epoch: EPOCH, photoId: PHOTO_ID, key: await aeadKey(), ct }),
      "decrypt_failed",
    );
    await expectCryptoError(() => openPhoto(k, profileCt), "decrypt_failed");
    await expectCryptoError(() => openProfile(k, ct), "decrypt_failed");
  });
});

describe("invite profile snapshot", () => {
  it("round-trips every snapshot variant within the capsule bound", async () => {
    const k = await aeadKey();
    for (const value of inviteVariants()) {
      const ct = await sealInvite(k, value);
      expect(ct.length).toBeLessThanOrEqual(INVITE_PROFILE_CT_MAX_BYTES);
      await expect(openInvite(k, ct)).resolves.toEqual(value);
    }
  });

  it("emits canonical snapshot JSON with the base64url photo inline", async () => {
    const k = await aeadKey();
    const jpeg = toBase64Url(JPEG);
    const ct = await sealInvite(k, { v: 1, name: "Time A", avatar: { kind: "photo", jpeg } });
    expect(fromUtf8(await aeadOpen(k, ct, encodeFields("invite-group-profile", INVITE_FIELDS)))).toBe(
      `{"v":1,"name":"Time A","avatar":{"kind":"photo","jpeg":"${jpeg}"}}`,
    );
  });

  it("rejects wrong photo envelopes in the snapshot", async () => {
    const k = await aeadKey();
    const oversize = new Uint8Array(GROUP_PHOTO_MAX_BYTES + 1);
    oversize.set(JPEG);
    const sealJpeg = (jpeg: string) => sealInvite(k, { v: 1, name: "x", avatar: { kind: "photo", jpeg } });
    for (const jpeg of ["%%%", `${toBase64Url(JPEG)}=`, toBase64Url(PNG), "", toBase64Url(oversize)]) {
      await expectCryptoError(() => sealJpeg(jpeg), "malformed");
    }
    const forgedPhotoId = utf8('{"v":1,"name":"x","avatar":{"kind":"photo","photoId":"nope"}}');
    await expectCryptoError(
      async () => openInvite(k, await forge(k, INVITE_FIELDS, forgedPhotoId, "invite-group-profile")),
      "malformed",
    );
    const longName = utf8(`{"v":1,"name":"${"a".repeat(4000)}","avatar":{"kind":"initials"}}`);
    await expectCryptoError(
      async () => openInvite(k, await forge(k, INVITE_FIELDS, longName, "invite-group-profile")),
      "malformed",
    );
  });

  it("rejects profile epoch, revision and group swaps", async () => {
    const k = await aeadKey();
    const ct = await sealInvite(k, inviteVariants()[0]);
    await expectCryptoError(() => openInvite(k, ct, OTHER_GROUP_ID, EPOCH, REVISION), "decrypt_failed");
    await expectCryptoError(() => openInvite(k, ct, GROUP_ID, EPOCH + 1, REVISION), "decrypt_failed");
    await expectCryptoError(() => openInvite(k, ct, GROUP_ID, EPOCH, REVISION + 1), "decrypt_failed");
    await expectCryptoError(() => openInvite(k, ct, GROUP_ID, 0, REVISION), "malformed");
    await expectCryptoError(() => openInvite(k, ct, GROUP_ID, EPOCH, 1.5), "malformed");
    await expectCryptoError(() => openInvite(k, ct, GROUP_ID, 2147483648, REVISION), "malformed");
  });
});

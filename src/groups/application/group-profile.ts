import { z } from "zod/mini";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  openGroupPhoto,
  openGroupProfile,
  openInviteProfile,
  sealGroupPhoto,
  sealGroupProfile,
  sealInviteProfile,
} from "@/groups/infrastructure/group-profile-format";
import { type GroupProfileV1, type GroupProfileWire, type InviteProfileV1 } from "../domain/group-profile";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, ok } from "@/shared/kernel/wire";
import { decodeGroupPhotoCt, GroupProfileWireSchema } from "@/groups/infrastructure/group-profile-wire";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey, requestGroupKeys } from "@/keys/application/load-group-keys";
import { epochKey } from "@/keys/application/epoch-keys";
import type { WireIssue } from "@/shared/kernel/wire";

type GroupProfileSnapshot = { wire: GroupProfileWire; value: GroupProfileV1 };

export type PhotoWrite = { photoId: string; jpeg: Uint8Array };

type InviteCapsule = { ct: Uint8Array; epoch: number; revision: number };

async function codec<T>(
  run: () => Promise<T>,
  code: "invalid_name" | "invalid_argument" | "invalid_payload",
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CryptoError) throw new RequestError(code, { cause: error });
    throw error;
  }
}

const MetadataProfileSchema = z.object({ profile: GroupProfileWireSchema });

function decodeMetadataProfile(raw: unknown): ValidationResult<GroupProfileWire | null, WireIssue> {
  const decoded = decodeWire(MetadataProfileSchema, raw);
  return decoded.ok ? ok(decoded.value.profile) : decoded;
}

async function readGroupProfileWire(groupId: string): Promise<GroupProfileWire> {
  const wire = await rpc(
    "get_group_ledger_metadata",
    { p_group_id: groupId, p_chat_version: 1 },
    decodeMetadataProfile,
  );
  if (wire === null) throw new RequestError("invalid_operation");
  return wire;
}

async function profileKey(groupId: string, epoch: number): Promise<CryptoKey> {
  const held = await epochKey(groupId, epoch);
  if (held !== null) return held;
  await requestGroupKeys();
  const synced = await epochKey(groupId, epoch);
  if (synced === null) throw new RequestError("group_locked");
  return synced;
}

export async function openGroupProfileWire(groupId: string, wire: GroupProfileWire): Promise<GroupProfileV1> {
  const key = await profileKey(groupId, wire.epoch);
  return codec(
    () => openGroupProfile({ groupId, epoch: wire.epoch, revision: wire.revision, key, ct: fromPgBytea(wire.ct) }),
    "invalid_payload",
  );
}

async function readGroupProfileSnapshot(groupId: string): Promise<GroupProfileSnapshot> {
  const wire = await readGroupProfileWire(groupId);
  return { wire, value: await openGroupProfileWire(groupId, wire) };
}

async function readGroupPhotoBytes(groupId: string, photoId: string, epoch: number): Promise<Uint8Array | null> {
  const ct = await rpc(
    "get_group_profile_photo",
    { p_group_id: groupId, p_photo_id: photoId },
    decodeGroupPhotoCt,
  );
  if (ct === null) return null;
  const key = await profileKey(groupId, epoch);
  return codec(
    () => openGroupPhoto({ groupId, epoch, photoId, key, ct: fromPgBytea(ct) }),
    "invalid_payload",
  );
}

export async function loadGroupPhoto(groupId: string, photoId: string): Promise<Blob | null> {
  const { wire, value } = await readGroupProfileSnapshot(groupId);
  if (value.avatar.kind !== "photo" || value.avatar.photoId !== photoId) return null;
  const jpeg = await readGroupPhotoBytes(groupId, photoId, wire.epoch);
  return jpeg === null ? null : new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" });
}

export async function setGroupProfile(input: {
  groupId: string;
  expectedRevision: number;
  value: GroupProfileV1;
  photo: PhotoWrite | null;
}): Promise<GroupProfileSnapshot> {
  const { groupId, expectedRevision, value, photo } = input;
  const { epoch, key } = await currentEpochKey(groupId);
  const revision = expectedRevision + 1;
  const profileCt = toPgBytea(
    await codec(() => sealGroupProfile({ groupId, epoch, revision, key, value }), "invalid_argument"),
  );
  const photoCt = photo === null
    ? null
    : toPgBytea(
      await codec(
        () => sealGroupPhoto({ groupId, epoch, photoId: photo.photoId, key, bytes: photo.jpeg }),
        "invalid_argument",
      ),
    );
  try {
    await rpcVoid("set_group_avatar", {
      p_group_id: groupId,
      p_expected_profile_revision: expectedRevision,
      p_profile_epoch: epoch,
      p_profile_ct: profileCt,
      p_photo_id: photo?.photoId,
      p_photo_ct: photoCt ?? undefined,
    });
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "network") throw error;
    const landed = await readGroupProfileWire(groupId).then(
      (wire) => wire.ct === profileCt,
      () => false,
    );
    if (!landed) throw error;
  }
  return { wire: { epoch, revision, ct: profileCt }, value };
}

async function photoAtEpoch(groupId: string, snapshot: GroupProfileSnapshot): Promise<PhotoWrite | null> {
  const { avatar } = snapshot.value;
  if (avatar.kind !== "photo") return null;
  const jpeg = await readGroupPhotoBytes(groupId, avatar.photoId, snapshot.wire.epoch);
  if (jpeg === null) throw new RequestError("invalid_payload");
  return { photoId: avatar.photoId, jpeg };
}

export async function groupProfileAtCurrentEpoch(groupId: string): Promise<GroupProfileSnapshot> {
  const current = await readGroupProfileSnapshot(groupId);
  const { epoch } = await currentEpochKey(groupId);
  if (current.wire.epoch === epoch) return current;
  const photo = await photoAtEpoch(groupId, current);
  return setGroupProfile({
    groupId,
    expectedRevision: current.wire.revision,
    value: current.value,
    photo,
  });
}

export async function sealCreationProfile(input: { groupId: string; key: CryptoKey; name: string }): Promise<Uint8Array> {
  return codec(
    () =>
      sealGroupProfile({
        groupId: input.groupId,
        epoch: 1,
        revision: 1,
        key: input.key,
        value: { v: 1, name: input.name.trim(), avatar: { kind: "initials" } },
      }),
    "invalid_name",
  );
}

async function inviteAvatar(groupId: string, snapshot: GroupProfileSnapshot): Promise<InviteProfileV1["avatar"]> {
  const { avatar } = snapshot.value;
  if (avatar.kind !== "photo") return avatar;
  const jpeg = await readGroupPhotoBytes(groupId, avatar.photoId, snapshot.wire.epoch);
  if (jpeg === null) throw new RequestError("invalid_payload");
  return { kind: "photo", jpeg: toBase64Url(jpeg) };
}

export async function sealInviteCapsule(input: { groupId: string; linkKey: Uint8Array }): Promise<InviteCapsule> {
  const snapshot = await groupProfileAtCurrentEpoch(input.groupId);
  const avatar = await inviteAvatar(input.groupId, snapshot);
  const key = await importAeadKey(input.linkKey);
  const ct = await codec(
    () =>
      sealInviteProfile({
        groupId: input.groupId,
        profileEpoch: snapshot.wire.epoch,
        profileRevision: snapshot.wire.revision,
        key,
        value: { v: 1, name: snapshot.value.name, avatar },
      }),
    "invalid_argument",
  );
  return { ct, epoch: snapshot.wire.epoch, revision: snapshot.wire.revision };
}

export async function openInviteCapsule(input: {
  groupId: string;
  linkKey: Uint8Array;
  wire: GroupProfileWire;
}): Promise<InviteProfileV1> {
  return codec(
    async () => {
      const key = await importAeadKey(input.linkKey);
      return openInviteProfile({
        groupId: input.groupId,
        profileEpoch: input.wire.epoch,
        profileRevision: input.wire.revision,
        key,
        ct: fromPgBytea(input.wire.ct),
      });
    },
    "invalid_payload",
  );
}

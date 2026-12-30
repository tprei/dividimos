import { GROUP_PHOTO_MAX_BYTES } from "@/groups/infrastructure/group-profile-format";
import { type GroupAvatarEmoji, type GroupProfileV1 } from "../domain/group-profile";
import { compressImage, ImagePolicyError } from "@/shared/device/compress-image";
import { RequestError } from "@/shared/kernel/request-error";
import { editGroupProfile } from "@/groups/application/edit-group-profile";
import { loadGroup } from "@/groups/application/load-group";
import { groupProfileAtCurrentEpoch, setGroupProfile, type PhotoWrite } from "./group-profile";
import { currentSession } from "@/shared/backend/session";

export type GroupAvatarUpdate =
  { kind: "initials" } | { kind: "emoji"; emoji: GroupAvatarEmoji } | { kind: "photo"; file: File };

type PreparedAvatar = { avatar: GroupProfileV1["avatar"]; photo: PhotoWrite | null };

const PHOTO_QUALITIES = [0.8, 0.65, 0.5];

async function compressFile(file: File, quality: number): Promise<Blob> {
  try {
    return await compressImage(file, { maxSize: 512, quality, type: "image/jpeg" });
  } catch (error) {
    throw new RequestError("invalid_argument", {
      message:
        error instanceof ImagePolicyError
          ? "A foto é grande demais. Escolha uma menor."
          : "Não deu para preparar essa foto. Tente outra.",
      cause: error,
    });
  }
}

async function photoJpeg(file: File): Promise<Uint8Array> {
  for (const quality of PHOTO_QUALITIES) {
    const jpeg = new Uint8Array(await (await compressFile(file, quality)).arrayBuffer());
    if (jpeg.byteLength <= GROUP_PHOTO_MAX_BYTES) return jpeg;
  }
  throw new RequestError("invalid_argument", {
    message: "A foto ficou grande demais depois de comprimir. Escolha uma imagem menor.",
  });
}

async function prepareAvatar(avatar: GroupAvatarUpdate): Promise<PreparedAvatar> {
  if (avatar.kind === "initials") return { avatar: { kind: "initials" }, photo: null };
  if (avatar.kind === "emoji") return { avatar: { kind: "emoji", emoji: avatar.emoji }, photo: null };
  const photoId = crypto.randomUUID();
  const jpeg = await photoJpeg(avatar.file);
  return { avatar: { kind: "photo", photoId }, photo: { photoId, jpeg } };
}

export async function changeGroupPhoto(groupId: string, avatar: GroupAvatarUpdate): Promise<void> {
  const session = currentSession();
  const next = await prepareAvatar(avatar);
  try {
    await editGroupProfile(groupId, async () => {
      const current = await groupProfileAtCurrentEpoch(groupId);
      await setGroupProfile({
        groupId,
        expectedRevision: current.wire.revision,
        value: { v: 1, name: current.value.name, avatar: next.avatar },
        photo: next.photo,
      });
    });
  } catch (error) {
    if (error instanceof RequestError && error.code === "invalid_operation") {
      throw new RequestError("invalid_argument", {
        message: "Não dá para definir avatar de uma conversa direta.",
        cause: error,
      });
    }
    throw error;
  }
  session.assertCurrent();
  await loadGroup(groupId);
}

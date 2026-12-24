import type { GroupAvatarEmoji } from "@/groups/domain/group-profile";
import type { GroupAvatarUpdate } from "@/groups/application/change-group-photo";
import type { GroupAvatar as GroupAvatarData } from "@/groups/domain/group";

export const AVATAR_EMOJI = [
  { emoji: "🏠", label: "Casa" },
  { emoji: "🍻", label: "Brinde" },
  { emoji: "🍕", label: "Pizza" },
  { emoji: "🏖️", label: "Praia" },
  { emoji: "✈️", label: "Viagem" },
  { emoji: "⚽", label: "Futebol" },
  { emoji: "🎉", label: "Festa" },
  { emoji: "🐱", label: "Gato" },
] satisfies ReadonlyArray<{ emoji: GroupAvatarEmoji; label: string }>;

export type Selection =
  | { kind: "initials" }
  | { kind: "emoji"; emoji: GroupAvatarEmoji }
  | { kind: "photo"; file: File | null; previewUrl: string; photoId: string | null };

export function selectionFromAvatar(avatar: GroupAvatarData | undefined): Selection {
  if (avatar?.kind === "emoji") return avatar;
  if (avatar?.kind === "photo") {
    return { kind: "photo", file: null, previewUrl: "", photoId: avatar.photoId };
  }
  return { kind: "initials" };
}

export function toAvatarUpdate(selection: Selection): GroupAvatarUpdate | null {
  if (selection.kind !== "photo") return selection;
  return selection.file === null ? null : { kind: "photo", file: selection.file };
}

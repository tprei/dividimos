export type GroupAvatarEmoji = "🏠" | "🍻" | "🍕" | "🏖️" | "✈️" | "⚽" | "🎉" | "🐱";

export type GroupProfileV1 = {
  v: 1;
  name: string;
  avatar: { kind: "initials" } | { kind: "emoji"; emoji: GroupAvatarEmoji } | { kind: "photo"; photoId: string };
};

export type GroupProfileWire = { epoch: number; revision: number; ct: string };

export type InviteProfileV1 = {
  v: 1;
  name: string;
  avatar: { kind: "initials" } | { kind: "emoji"; emoji: GroupAvatarEmoji } | { kind: "photo"; jpeg: string };
};

import type { GroupProfileWire } from "@/groups/infrastructure/group-profile-format";
import { decodeInviteProfileWire } from "@/groups/infrastructure/group-profile-wire";
import { JsonObject } from "@/shared/kernel/wire";

export interface InvitePreview {
  memberCount: number | null;
  creatorName: string | null;
  valid: boolean;
  groupId: string | null;
  currentEpoch: number | null;
  sealedKeyring: string | null;
  profilePreview: GroupProfileWire | null;
}

export const INVALID_INVITE_MESSAGE = "Este convite não é mais válido.";

export function parseInvitePreview(raw: unknown): InvitePreview | null {
  const parsed = JsonObject.safeParse(raw);
  if (!parsed.success) return null;
  const record = parsed.data;
  const memberCount = typeof record.memberCount === "number" ? record.memberCount : null;
  const creatorName = typeof record.creatorName === "string" ? record.creatorName : null;
  const groupId = typeof record.groupId === "string" ? record.groupId : null;
  const currentEpoch = typeof record.currentEpoch === "number" ? record.currentEpoch : null;
  const sealedKeyring = typeof record.sealedKeyring === "string" ? record.sealedKeyring : null;
  const profile = decodeInviteProfileWire(record.profilePreview);
  const profilePreview = profile.ok ? profile.value : null;
  const valid = record.valid === true && profilePreview !== null;
  return { memberCount, creatorName, valid, groupId, currentEpoch, sealedKeyring, profilePreview };
}
